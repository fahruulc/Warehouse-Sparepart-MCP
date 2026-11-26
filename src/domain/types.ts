export type TransactionType = "RECEIVE" | "ISSUE" | "ADJUST_IN" | "ADJUST_OUT";

export type StockOpnameStatus = "COUNTED" | "ADJUSTED";

export type StockHealthStatus = "HEALTHY" | "LOW STOCK" | "OUT OF STOCK";

export interface ItemMaster {
  sku: string;
  itemName: string;
  categoryId: string;
  description: string;
  unit: string;
  minStock: number;
  reorderQty: number;
  unitCost: number;
  preferredSupplierId: string | null;
  defaultLocationId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryMaster {
  categoryId: string;
  categoryName: string;
  description: string;
  isActive: boolean;
}

export interface LocationMaster {
  locationId: string;
  warehouseCode: string;
  zone: string;
  rack: string;
  bin: string;
  description: string;
  isActive: boolean;
}

export interface SupplierMaster {
  supplierId: string;
  supplierName: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  isActive: boolean;
}

export interface InventoryTransaction {
  transactionId: string;
  transactionDate: string;
  transactionType: TransactionType;
  sku: string;
  quantity: number;
  unitCost: number | null;
  supplierId: string | null;
  referenceNo: string;
  destinationOrDepartment: string | null;
  locationId: string;
  performedBy: string;
  notes: string | null;
  idempotencyKey: string;
  createdAt: string;
}

export interface StockOpname {
  opnameId: string;
  opnameDate: string;
  sku: string;
  locationId: string;
  systemQuantity: number;
  countedQuantity: number;
  variance: number;
  reason: string;
  status: StockOpnameStatus;
  countedBy: string;
  approvedBy: string | null;
  createdAt: string;
}

export interface StockBalance {
  sku: string;
  itemName: string;
  categoryId: string;
  unit: string;
  minStock: number;
  totalReceived: number;
  totalIssued: number;
  currentStock: number;
  stockStatus: StockHealthStatus;
  defaultLocationId: string;
  lastTransactionAt: string | null;
}

export interface LocationBalance {
  locationId: string;
  currentStock: number;
  totalReceived: number;
  totalIssued: number;
}

export interface AuthoritativeStockBalance {
  sku: string;
  itemName: string;
  categoryId: string;
  unit: string;
  minStock: number;
  currentStock: number;
  totalReceived: number;
  totalIssued: number;
  stockStatus: StockHealthStatus;
  defaultLocationId: string;
  locations: LocationBalance[];
  lastTransactionAt: string | null;
}

export interface TransactionResult {
  transactionId: string;
  sku: string;
  transactionType: TransactionType;
  quantity: number;
  locationId: string;
  previousStock: number;
  currentStock: number;
  unit: string;
  timestamp: string;
  idempotentReplay?: boolean;
}

export interface OpnameResult {
  opnameId: string;
  sku: string;
  locationId: string;
  systemQuantity: number;
  countedQuantity: number;
  variance: number;
  status: StockOpnameStatus;
  timestamp: string;
}

export interface AdjustmentResult {
  opnameId: string;
  transactionId: string | null;
  sku: string;
  locationId: string;
  adjustmentType: "ADJUST_IN" | "ADJUST_OUT" | "NONE";
  quantity: number;
  previousStock: number;
  currentStock: number;
  unit: string;
  status: "ADJUSTED";
  timestamp: string;
}

export interface WarehouseSummary {
  warehouseCode: string;
  totalActiveSkus: number;
  totalUnitsOnHand: number;
  lowStockCount: number;
  outOfStockCount: number;
  recentMovementsCount: number;
  calculatedAt: string;
}
