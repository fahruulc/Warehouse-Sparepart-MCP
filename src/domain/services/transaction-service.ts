import { DomainError, ERROR_CODES } from "../errors.js";
import type { TransactionResult } from "../types.js";
import { roundPrecision, validateQuantity } from "../validation.js";
import type { InventoryService } from "./inventory-service.js";
import type { ISheetsRepository } from "../../infrastructure/sheets/sheets-repository.js";

export interface ReceiveGoodsInput {
  sku: string;
  quantity: number;
  supplierId: string;
  locationId: string;
  referenceNo: string;
  unitCost?: number | null | undefined;
  notes?: string | null | undefined;
  performedBy?: string | undefined;
  idempotencyKey: string;
}

export interface IssueGoodsInput {
  sku: string;
  quantity: number;
  destinationOrDepartment: string;
  locationId: string;
  referenceNo: string;
  notes?: string | null | undefined;
  performedBy?: string | undefined;
  idempotencyKey: string;
}

export class TransactionService {
  private repo: ISheetsRepository;
  private inventoryService: InventoryService;

  constructor(repo: ISheetsRepository, inventoryService: InventoryService) {
    this.repo = repo;
    this.inventoryService = inventoryService;
  }

  /**
   * Validates active status of SKU and Location references.
   */
  private async validateCommonReferences(sku: string, locationId: string) {
    const item = await this.repo.getItemBySku(sku);
    if (!item) {
      throw new DomainError(
        ERROR_CODES.ITEM_NOT_FOUND,
        `Item with SKU '${sku}' does not exist.`
      );
    }
    if (!item.isActive) {
      throw new DomainError(
        ERROR_CODES.ITEM_INACTIVE,
        `Item with SKU '${sku}' is inactive and cannot be transacted.`
      );
    }

    const locations = await this.repo.getLocations();
    const loc = locations.find((l) => l.locationId.toUpperCase() === locationId.trim().toUpperCase());
    if (!loc) {
      throw new DomainError(
        ERROR_CODES.REFERENCE_NOT_FOUND,
        `Location '${locationId}' does not exist.`
      );
    }
    if (!loc.isActive) {
      throw new DomainError(
        ERROR_CODES.REFERENCE_NOT_FOUND,
        `Location '${locationId}' is marked inactive.`
      );
    }

    return { item, location: loc };
  }

  /**
   * Inbound Stock Receiving
   */
  public async receiveGoods(input: ReceiveGoodsInput): Promise<TransactionResult> {
    const { item, location } = await this.validateCommonReferences(input.sku, input.locationId);

    // Validate supplier
    const suppliers = await this.repo.getSuppliers();
    const supplier = suppliers.find(
      (s) => s.supplierId.toUpperCase() === input.supplierId.trim().toUpperCase()
    );
    if (!supplier) {
      throw new DomainError(
        ERROR_CODES.REFERENCE_NOT_FOUND,
        `Supplier '${input.supplierId}' does not exist.`
      );
    }
    if (!supplier.isActive) {
      throw new DomainError(
        ERROR_CODES.REFERENCE_NOT_FOUND,
        `Supplier '${input.supplierId}' is marked inactive.`
      );
    }

    const validatedQty = validateQuantity(input.quantity, item.unit);

    // Idempotency check
    const existingTxn = await this.repo.getTransactionByIdempotencyKey(input.idempotencyKey);
    if (existingTxn) {
      if (
        existingTxn.sku.toUpperCase() === item.sku.toUpperCase() &&
        existingTxn.transactionType === "RECEIVE" &&
        existingTxn.quantity === validatedQty &&
        existingTxn.locationId.toUpperCase() === location.locationId.toUpperCase()
      ) {
        // Return existing transaction result
        const currentBalance = await this.inventoryService.getStockBalance(item.sku);
        return {
          transactionId: existingTxn.transactionId,
          sku: item.sku,
          transactionType: "RECEIVE",
          quantity: validatedQty,
          locationId: location.locationId,
          previousStock: roundPrecision(currentBalance.currentStock - validatedQty),
          currentStock: currentBalance.currentStock,
          unit: item.unit,
          timestamp: existingTxn.transactionDate,
          idempotentReplay: true,
        };
      }

      throw new DomainError(
        ERROR_CODES.IDEMPOTENCY_CONFLICT,
        `Idempotency key '${input.idempotencyKey}' was already used with a different transaction payload.`
      );
    }

    // Capture stock balance before mutation
    const balanceBefore = await this.inventoryService.getStockBalance(item.sku);
    const locBalanceBefore = balanceBefore.locations.find((l) => l.locationId === location.locationId)?.currentStock ?? 0;

    const now = new Date().toISOString();
    const createdTxn = await this.repo.appendTransaction({
      transactionDate: now,
      transactionType: "RECEIVE",
      sku: item.sku,
      quantity: validatedQty,
      unitCost: input.unitCost ?? item.unitCost,
      supplierId: supplier.supplierId,
      referenceNo: input.referenceNo.trim(),
      destinationOrDepartment: null,
      locationId: location.locationId,
      performedBy: input.performedBy ?? "operator",
      notes: input.notes ?? null,
      idempotencyKey: input.idempotencyKey.trim(),
    });

    return {
      transactionId: createdTxn.transactionId,
      sku: item.sku,
      transactionType: "RECEIVE",
      quantity: validatedQty,
      locationId: location.locationId,
      previousStock: locBalanceBefore,
      currentStock: roundPrecision(locBalanceBefore + validatedQty),
      unit: item.unit,
      timestamp: now,
    };
  }

  /**
   * Outbound Stock Issuance
   */
  public async issueGoods(input: IssueGoodsInput): Promise<TransactionResult> {
    const { item, location } = await this.validateCommonReferences(input.sku, input.locationId);

    if (!input.destinationOrDepartment || input.destinationOrDepartment.trim().length === 0) {
      throw new DomainError(
        ERROR_CODES.VALIDATION_ERROR,
        "Field 'destinationOrDepartment' is required for issuing stock."
      );
    }

    const validatedQty = validateQuantity(input.quantity, item.unit);

    // Idempotency check
    const existingTxn = await this.repo.getTransactionByIdempotencyKey(input.idempotencyKey);
    if (existingTxn) {
      if (
        existingTxn.sku.toUpperCase() === item.sku.toUpperCase() &&
        existingTxn.transactionType === "ISSUE" &&
        existingTxn.quantity === validatedQty &&
        existingTxn.locationId.toUpperCase() === location.locationId.toUpperCase()
      ) {
        const currentBalance = await this.inventoryService.getStockBalance(item.sku);
        return {
          transactionId: existingTxn.transactionId,
          sku: item.sku,
          transactionType: "ISSUE",
          quantity: validatedQty,
          locationId: location.locationId,
          previousStock: roundPrecision(currentBalance.currentStock + validatedQty),
          currentStock: currentBalance.currentStock,
          unit: item.unit,
          timestamp: existingTxn.transactionDate,
          idempotentReplay: true,
        };
      }

      throw new DomainError(
        ERROR_CODES.IDEMPOTENCY_CONFLICT,
        `Idempotency key '${input.idempotencyKey}' was already used with a different transaction payload.`
      );
    }

    // Authoritative stock calculation before write (checked at specific location and warehouse wide)
    const balanceBefore = await this.inventoryService.getStockBalance(item.sku);
    const locBalanceBefore = balanceBefore.locations.find((l) => l.locationId === location.locationId)?.currentStock ?? 0;

    if (locBalanceBefore < validatedQty) {
      throw new DomainError(
        ERROR_CODES.INSUFFICIENT_STOCK,
        `Insufficient stock for SKU '${item.sku}' at location '${location.locationId}'. Available: ${locBalanceBefore} ${item.unit}, requested: ${validatedQty} ${item.unit}.`
      );
    }

    const now = new Date().toISOString();
    const createdTxn = await this.repo.appendTransaction({
      transactionDate: now,
      transactionType: "ISSUE",
      sku: item.sku,
      quantity: validatedQty,
      unitCost: item.unitCost,
      supplierId: null,
      referenceNo: input.referenceNo.trim(),
      destinationOrDepartment: input.destinationOrDepartment.trim(),
      locationId: location.locationId,
      performedBy: input.performedBy ?? "operator",
      notes: input.notes ?? null,
      idempotencyKey: input.idempotencyKey.trim(),
    });

    return {
      transactionId: createdTxn.transactionId,
      sku: item.sku,
      transactionType: "ISSUE",
      quantity: validatedQty,
      locationId: location.locationId,
      previousStock: locBalanceBefore,
      currentStock: roundPrecision(locBalanceBefore - validatedQty),
      unit: item.unit,
      timestamp: now,
    };
  }
}
