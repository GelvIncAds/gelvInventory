export type AdCategory =
  | 'Tarpaulin'
  | 'Panaflex'
  | 'Stickers'
  | 'Photopapers'
  | 'Paperstocks'
  | 'Inks'
  | 'Films'
  | 'Tape'
  | 'Miscellaneous';

export interface AdItemSpecs {
  resolution?: string;
  operatingHours?: string;
  minLoopFrequency?: string;
  targetDemographic?: string;
  peakHours?: string;
  spotDurationSec?: number;
}

export interface AdItem {
  id: string;
  sku?: string;
  brand?: string;
  title: string;
  category: AdCategory;
  location?: string;
  city?: string;
  dimensions?: string;
  thickness?: string;
  dailyImpressions: number;
  dailyPrice?: number;
  monthlyPrice?: number;
  dailyReach?: number;
  unit?: string;
  stock: number;
  totalCapacity?: number;
  lowStockThreshold?: number;
  criticalStockThreshold?: number;
  stockCondition?: 'Available' | 'Needs Ordering' | 'Critical Condition' | 'Sold Out';
  status: 'Available' | 'Low Stock' | 'Sold Out' | 'Under Maintenance';
  imageUrl?: string;
  description: string;
  specs: AdItemSpecs;
  lastUpdated: string;
}

export interface TemporaryAdminClearance {
  active: boolean;
  grantedAt: string;
  expiresAt: string;
  grantedBy: string;
  reason?: string;
  revokedAt?: string;
}

export interface GoogleUser {
  id: string;
  name: string;
  email: string;
  picture: string;
  givenName?: string;
  nickname?: string;
  branchName?: string;
  branchCode?: string;
  role?: string;
  accountStatus?: 'Active' | 'Locked' | 'Suspended' | 'Pending Verification';
  authProvider?: 'google' | 'password' | 'admin-created';
  createdAt?: string;
  lastLogin?: string;
  tempPassword?: string;
  phone?: string;
  department?: string;
  temporaryAdminClearance?: TemporaryAdminClearance | null;
}

export interface EmployeeAccount {
  id: string;
  uid?: string;
  name: string;
  nickname?: string;
  email: string;
  branchName: string;
  branchCode: string;
  role: string;
  department?: string;
  phone?: string;
  status: 'Active' | 'Locked' | 'Suspended' | 'Pending Verification';
  authProvider: 'google' | 'password' | 'admin-created';
  createdAt: string;
  lastLogin?: string;
  lastPasswordReset?: string;
  resetRecoveryToken?: string;
  recoveryNote?: string;
  tempPassword?: string;
  picture?: string;
  adminDbAccess?: boolean;
  temporaryAdminClearance?: TemporaryAdminClearance | null;
}

export interface Inquiry {
  id: string;
  itemId: string;
  itemTitle: string;
  userEmail: string;
  userName: string;
  durationDays: number;
  requestedUnits: number;
  startDate: string;
  totalAmount: number;
  status: 'Pending' | 'Confirmed' | 'Completed';
  createdAt: string;
  pdfDataUrl?: string;
  sentToAdmins?: string[];
}

export interface BranchRequestItem {
  itemId: string;
  itemTitle: string;
  category: AdCategory | string;
  requestedQuantity: number;
  priority?: 'Normal' | 'High Priority' | 'Emergency Restock';
  sku?: string;
  brand?: string;
  dimensions?: string;
  thickness?: string;
  specs?: string;
  unitPrice?: number;
  unit?: string;
  notes?: string;
  isCustom?: boolean;
}

export interface BranchRequestNotification {
  id: string;
  type: 'Approval Notice' | 'Shipped Out' | 'Delivered' | 'General Update' | 'Waybill & Shipment Dispatched' | 'Request Declined';
  title: string;
  message: string;
  timestamp: string;
  sentBy: string;
  recipientEmail: string;
  delivered?: boolean;
  details?: {
    shippingStatus?: string;
    courierName?: string;
    trackingNumber?: string;
    estimatedDeliveryDate?: string;
  };
}

export interface BranchRequest {
  id: string;
  branchName: string;
  branchCode: string;
  requesterName: string;
  requesterEmail: string;
  requesterRole: string;
  requiredByDate: string;
  priority: 'Normal' | 'High Priority' | 'Emergency Restock';
  purpose: string;
  items: BranchRequestItem[];
  status: 'Pending HQ Review' | 'Approved & Dispatched' | 'Partial Delivery' | 'Completed' | 'Declined' | 'Cancelled';
  shippingStatus?: 'Pending Fulfillment' | 'Preparing for Dispatch' | 'Dispatched' | 'Shipped Out & En Route' | 'Delivered' | 'Ready for Pickup';
  stockDeducted?: boolean;
  stockDeductedAt?: string;
  courierName?: string;
  trackingNumber?: string;
  estimatedDeliveryDate?: string;
  shippedAt?: string;
  deliveredAt?: string;
  lastNotifiedAt?: string;
  notifications?: BranchRequestNotification[];
  createdAt: string;
  updatedAt: string;
  hqNotes?: string;
  pdfDataUrl?: string;
  dispatchedToEmail?: string;
  sentToEmails?: string[];
  emailSentAt?: string;
  emailSentTo?: string;
  emailMessageId?: string;
}

export interface StockAuditLog {
  id: string;
  itemId: string;
  itemTitle: string;
  previousStock: number;
  newStock: number;
  updatedBy: string;
  timestamp: string;
  reason: string;
  requestId?: string;
  requestStatus?: string;
  branchName?: string;
  branchCode?: string;
  requesterName?: string;
  requesterEmail?: string;
}

export interface InventoryStats {
  totalItems: number;
  totalStockAvailable: number;
  totalDailyReach: number;
  lowStockCount: number;
  soldOutCount: number;
  categoriesCount: Record<string, number>;
}

export interface NotebookSource {
  id: string;
  title: string;
  type: 'portal_inventory' | 'portal_requests' | 'portal_logs' | 'portal_branches' | 'portal_employees' | 'note' | 'file';
  content: string;
  enabled: boolean;
  addedAt: string;
}

export interface NotebookChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: string[];
  createdAt: string;
}

export interface NotebookStudioNote {
  id: string;
  title: string;
  mode:
    | 'briefing'
    | 'faq'
    | 'restock_plan'
    | 'employee_report'
    | 'inventory_report'
    | 'requisitions_report'
    | 'operations_report'
    | 'audio_overview'
    | 'saved_answer';
  content: string;
  audioBase64?: string;
  audioMimeType?: string;
  createdAt: string;
}

export interface NotebookWorkspace {
  id: string;
  title: string;
  description?: string;
  sources: NotebookSource[];
  messages: NotebookChatMessage[];
  notes: NotebookStudioNote[];
  updatedAt: string;
  createdAt: string;
  createdBy?: string;
}

export type PrintQueueStatus =
  | 'Pending Completion'
  | 'Processing'
  | 'Printed'
  | 'Completed';

export type PrintQueuePriority = 'Normal' | 'Urgent' | 'Rush';

export interface PrintQueueStatusEvent {
  status: PrintQueueStatus;
  updatedBy: string;
  updatedByEmail: string;
  updatedByBranch: string;
  updatedByBranchCode: string;
  timestamp: string;
  note?: string;
}

export interface PrintQueueRequest {
  id: string;
  jobTitle: string;
  branchName: string;
  branchCode: string;
  requesterName: string;
  requesterEmail: string;
  requesterRole: string;
  materialType: string;
  dimensions: string;
  quantity: number;
  unit: string;
  machineReason: string;
  priority: PrintQueuePriority;
  dueDate: string;
  fileLink?: string;
  notes?: string;
  status: PrintQueueStatus;
  statusHistory: PrintQueueStatusEvent[];
  createdAt: string;
  updatedAt: string;
  processingAt?: string;
  printedAt?: string;
  completedAt?: string;
  assignedOperator?: string;
  hqNotes?: string;
}

export interface PrintQueueSheetConfig {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  sheetTitle: string;
  connectedByEmail: string;
  connectedByName: string;
  connectedAt: string;
  lastSyncedAt?: string;
  lastSyncedCount?: number;
}

export interface ChatSenderProfile {
  email: string;
  name: string;
  nickname?: string;
  picture?: string;
  branchName?: string;
  branchCode?: string;
  role?: string;
  updatedAt?: string;
}

export interface TeamChatMessage {
  id: string;
  senderUid: string;
  senderName: string;
  senderNickname?: string;
  senderEmail: string;
  senderPicture?: string;
  senderBranchName: string;
  senderBranchCode: string;
  senderRole: string;
  text: string;
  createdAt: string;
  createdAtMs?: number;
  editedAt?: string;
  deletedForEveryone?: boolean;
  deletedAt?: string;
  deletedByName?: string;
  conversationId?: string;
  isDirect?: boolean;
  recipientEmail?: string;
  participants?: string[];
}

