import { DomainError, ERROR_CODES } from "../errors.js";
import type { AdjustmentResult, OpnameResult } from "../types.js";
import { roundPrecision, validateQuantity } from "../validation.js";
import type { InventoryService } from "./inventory-service.js";
import type { ISheetsRepository } from "../../infrastructure/sheets/sheets-repository.js";

export interface CreateStockOpnameInput {
  sku: string;
  locationId: string;
  countedQuantity: number;
  reason: string;
  countedBy?: string | undefined;
  idempotencyKey: string;
}

export interface ApproveStockAdjustmentInput {
  opnameId: string;
  approvalReason: string;
  approvedBy?: string | undefined;
  confirmation: boolean;
  idempotencyKey: string;
}

export class OpnameService {
  private repo: ISheetsRepository;
  private inventoryService: InventoryService;

  constructor(repo: ISheetsRepository, inventoryService: InventoryService) {
    this.repo = repo;
    this.inventoryService = inventoryService;
  }

  /**
   * Records a physical count. Does NOT modify inventory balance.
   */
  public async createStockOpname(input: CreateStockOpnameInput): Promise<OpnameResult> {
    const item = await this.repo.getItemBySku(input.sku);
    if (!item) {
      throw new DomainError(
        ERROR_CODES.ITEM_NOT_FOUND,
        `Item with SKU '${input.sku}' does not exist.`
      );
    }
    if (!item.isActive) {
      throw new DomainError(
        ERROR_CODES.ITEM_INACTIVE,
        `Item with SKU '${input.sku}' is inactive.`
      );
    }

    const locations = await this.repo.getLocations();
    const loc = locations.find((l) => l.locationId.toUpperCase() === input.locationId.trim().toUpperCase());
    if (!loc || !loc.isActive) {
      throw new DomainError(
        ERROR_CODES.REFERENCE_NOT_FOUND,
        `Location '${input.locationId}' does not exist or is inactive.`
      );
    }

    if (!input.reason || input.reason.trim().length === 0) {
      throw new DomainError(
        ERROR_CODES.VALIDATION_ERROR,
        "Field 'reason' is required when creating a stock opname."
      );
    }

    const validatedCounted = validateQuantity(input.countedQuantity, item.unit, { allowZero: true });

    // Capture point-in-time authoritative stock quantity at this location
    const balance = await this.inventoryService.getStockBalance(item.sku);
    const locBalance = balance.locations.find((l) => l.locationId === loc.locationId)?.currentStock ?? 0;

    // Variance = Counted - System
    const variance = roundPrecision(validatedCounted - locBalance);
    const now = new Date().toISOString();

    const createdOpname = await this.repo.appendStockOpname({
      opnameDate: now,
      sku: item.sku,
      locationId: loc.locationId,
      systemQuantity: locBalance,
      countedQuantity: validatedCounted,
      variance,
      reason: input.reason.trim(),
      status: "COUNTED",
      countedBy: input.countedBy ?? "operator",
      approvedBy: null,
    });

    return {
      opnameId: createdOpname.opnameId,
      sku: item.sku,
      locationId: loc.locationId,
      systemQuantity: locBalance,
      countedQuantity: validatedCounted,
      variance,
      status: "COUNTED",
      timestamp: now,
    };
  }

  /**
   * Approves a stock opname discrepancy and applies compensating transaction.
   * Detects stale stock counts before applying adjustments.
   */
  public async approveStockAdjustment(input: ApproveStockAdjustmentInput): Promise<AdjustmentResult> {
    if (!input.confirmation) {
      throw new DomainError(
        ERROR_CODES.VALIDATION_ERROR,
        "Approval requires explicit confirmation (confirmation: true)."
      );
    }

    const opname = await this.repo.getStockOpnameById(input.opnameId);
    if (!opname) {
      throw new DomainError(
        ERROR_CODES.REFERENCE_NOT_FOUND,
        `Stock opname record '${input.opnameId}' does not exist.`
      );
    }

    if (opname.status === "ADJUSTED") {
      throw new DomainError(
        ERROR_CODES.VALIDATION_ERROR,
        `Stock opname '${input.opnameId}' has already been adjusted.`
      );
    }

    const item = await this.repo.getItemBySku(opname.sku);
    if (!item) {
      throw new DomainError(
        ERROR_CODES.ITEM_NOT_FOUND,
        `Master item for SKU '${opname.sku}' not found.`
      );
    }

    // Check for stale stock count (BR-10):
    // Have any transactions occurred for this SKU and location since opnameDate?
    const transactions = await this.repo.getTransactions({ sku: opname.sku });
    const subsequentTxns = transactions.filter(
      (t) =>
        t.locationId.toUpperCase() === opname.locationId.toUpperCase() &&
        t.transactionDate > opname.opnameDate
    );

    if (subsequentTxns.length > 0) {
      throw new DomainError(
        ERROR_CODES.STALE_STOCK_COUNT,
        `Stock for '${opname.sku}' at '${opname.locationId}' has changed since the count on ${opname.opnameDate}. Recount required.`
      );
    }

    const currentBalance = await this.inventoryService.getStockBalance(item.sku);
    const locBalance = currentBalance.locations.find((l) => l.locationId === opname.locationId)?.currentStock ?? 0;

    // Check if variance is zero
    if (opname.variance === 0) {
      return {
        opnameId: opname.opnameId,
        transactionId: null,
        sku: item.sku,
        locationId: opname.locationId,
        adjustmentType: "NONE",
        quantity: 0,
        previousStock: locBalance,
        currentStock: locBalance,
        unit: item.unit,
        status: "ADJUSTED",
        timestamp: new Date().toISOString(),
      };
    }

    const now = new Date().toISOString();
    let transactionType: "ADJUST_IN" | "ADJUST_OUT";
    let adjustmentQuantity: number;
    let resultingStock: number;

    if (opname.variance < 0) {
      // Shortage: system had more than counted, decrease stock
      transactionType = "ADJUST_OUT";
      adjustmentQuantity = Math.abs(opname.variance);
      resultingStock = roundPrecision(locBalance - adjustmentQuantity);

      if (resultingStock < 0) {
        throw new DomainError(
          ERROR_CODES.INSUFFICIENT_STOCK,
          `Cannot apply shortage adjustment: current stock ${locBalance} is less than adjustment quantity ${adjustmentQuantity}.`
        );
      }
    } else {
      // Surplus: counted more than system, increase stock
      transactionType = "ADJUST_IN";
      adjustmentQuantity = opname.variance;
      resultingStock = roundPrecision(locBalance + adjustmentQuantity);
    }

    // Check idempotency for the adjustment
    const existingTxn = await this.repo.getTransactionByIdempotencyKey(input.idempotencyKey);
    if (existingTxn) {
      if (
        existingTxn.sku.toUpperCase() === item.sku.toUpperCase() &&
        existingTxn.transactionType === transactionType &&
        existingTxn.quantity === adjustmentQuantity
      ) {
        return {
          opnameId: opname.opnameId,
          transactionId: existingTxn.transactionId,
          sku: item.sku,
          locationId: opname.locationId,
          adjustmentType: transactionType,
          quantity: adjustmentQuantity,
          previousStock: locBalance,
          currentStock: locBalance,
          unit: item.unit,
          status: "ADJUSTED",
          timestamp: existingTxn.transactionDate,
        };
      }
      throw new DomainError(
        ERROR_CODES.IDEMPOTENCY_CONFLICT,
        `Idempotency key '${input.idempotencyKey}' was already used with a different transaction.`
      );
    }

    const createdTxn = await this.repo.appendTransaction({
      transactionDate: now,
      transactionType,
      sku: item.sku,
      quantity: adjustmentQuantity,
      unitCost: item.unitCost,
      supplierId: null,
      referenceNo: opname.opnameId,
      destinationOrDepartment: `Adjustment: ${input.approvalReason.trim()}`,
      locationId: opname.locationId,
      performedBy: input.approvedBy ?? "supervisor",
      notes: `Approved discrepancy for ${opname.opnameId}. ${input.approvalReason}`,
      idempotencyKey: input.idempotencyKey.trim(),
    });

    return {
      opnameId: opname.opnameId,
      transactionId: createdTxn.transactionId,
      sku: item.sku,
      locationId: opname.locationId,
      adjustmentType: transactionType,
      quantity: adjustmentQuantity,
      previousStock: locBalance,
      currentStock: resultingStock,
      unit: item.unit,
      status: "ADJUSTED",
      timestamp: now,
    };
  }
}
