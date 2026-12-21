/**
 * GELV INC Advertising — Enterprise Supply Chain & Inventory System
 * Google Apps Script (V8 Runtime) Backend
 *
 * Persistence: Google Sheets (auto-provisioned workbook)
 * Provisioning Archive: Google Drive ("GELV_Provisioned_Users" folder)
 * Notifications: MailApp / Gmail dispatch to HQ (jade.gelv8@gmail.com) & branches
 */

const HQ_TARGET_EMAIL = 'jade.gelv8@gmail.com';
const HQ_SECONDARY_EMAIL = 'admingelv@gmail.com';
const HQ_TARGET_EMAILS = [HQ_TARGET_EMAIL, HQ_SECONDARY_EMAIL];
const HQ_TARGETS_DISPLAY = HQ_TARGET_EMAILS.join(', ');
const DEFAULT_ADMIN_PASSCODE = 'GELV2026';

function resolveHqTargetEmails_(senderEmail, activeUserEmail) {
  const s = String(senderEmail || '').trim().toLowerCase();
  const a = String(activeUserEmail || '').trim().toLowerCase();
  const actor = (s === HQ_TARGET_EMAIL || s === HQ_SECONDARY_EMAIL)
    ? s
    : ((a === HQ_TARGET_EMAIL || a === HQ_SECONDARY_EMAIL) ? a : (s || a));

  if (actor === HQ_TARGET_EMAIL) return [HQ_SECONDARY_EMAIL];
  if (actor === HQ_SECONDARY_EMAIL) return [HQ_TARGET_EMAIL];
  return HQ_TARGET_EMAILS.slice();
}
const SPREADSHEET_PROP_KEY = 'GELV_SPREADSHEET_ID';
const DRIVE_FOLDER_PROP_KEY = 'GELV_PROVISIONED_FOLDER_ID';
const DRIVE_FOLDER_NAME = 'GELV_Provisioned_Users';

const VALID_CATEGORIES = [
  'Tarpaulin',
  'Panaflex',
  'Stickers',
  'Photopapers',
  'Paperstocks',
  'Inks',
  'Films',
  'Tape',
  'Miscellaneous'
];

const COMPANY_ROLES = [
  'CEO',
  'Operations Manager',
  'Branch Manager',
  'Admin Executive',
  'Admin',
  'Admin Assistant',
  'Field Supervisor',
  'Sales Executive',
  'Sales Assistant',
  'Graphic Artist',
  'Logistics'
];

const ROLE_HIERARCHY_RANK = {
  'CEO': 5,
  'Operations Manager': 4,
  'Branch Manager': 3,
  'Admin Executive': 2,
  'Admin': 2,
  'Admin Assistant': 2,
  'Field Supervisor': 1,
  'Sales Executive': 1,
  'Sales Assistant': 0,
  'Graphic Artist': 0,
  'Logistics': 0
};

const ADMIN_DB_MINIMUM_RANK = 2;

const OFFICIAL_BRANCHES = [
  {
    name: 'GELV INC Advertising',
    code: 'GELV-01',
    location: 'Main Office - Door 11, TDRC BLDG, Sucat, Paranaque',
    badgeColor: '#2C28B5',
    managerRole: 'CEO',
    roles: ['CEO', 'Operations Manager', 'Admin Executive', 'Admin', 'Admin Assistant', 'Logistics'],
    description: 'Primary headquarters facility and central distribution warehouse.'
  },
  {
    name: 'Great Print & Sign',
    code: 'GPS-02',
    location: 'Door 0, TDRC BLDG, Sucat, Paranaque',
    badgeColor: '#F0593C',
    managerRole: 'Branch Manager',
    roles: ['Branch Manager', 'Graphic Artist', 'Sales Executive', 'Logistics'],
    description: 'Specializes in large format printing and billboard substrates.'
  },
  {
    name: 'VG Formera',
    code: 'VGF-03',
    location: 'BF Homes, Paranaque',
    badgeColor: '#E62792',
    managerRole: 'Branch Manager',
    roles: ['Branch Manager', 'Graphic Artist', 'Sales Assistant'],
    description: 'Storefront panaflex, acrylic signage, and industrial frames.'
  },
  {
    name: 'Kulay Advertising',
    code: 'KUL-04',
    location: 'Victor Medina, Kabihasnan, Paranaque',
    badgeColor: '#FFF50F',
    managerRole: 'Branch Manager',
    roles: ['Branch Manager', 'Graphic Artist', 'Sales Executive'],
    description: 'High-DPI photo papers, vinyl stickers, and color-accurate branding.'
  },
  {
    name: 'Taytay Print & Sign',
    code: 'TPS-05',
    location: 'Mayujane BLDG, East Road, Rizal',
    badgeColor: '#121212',
    managerRole: 'Branch Manager',
    roles: ['Branch Manager', 'Graphic Artist', 'Field Supervisor', 'Logistics'],
    description: 'Regional distribution and rapid turnaround sign fabrication.'
  }
];

const SHEET_SCHEMAS = {
  Inventory: [
    'id', 'sku', 'brand', 'title', 'category', 'location', 'city',
    'dimensions', 'thickness', 'dailyImpressions', 'dailyPrice', 'monthlyPrice',
    'unit', 'stock', 'status', 'imageUrl', 'description', 'specsJson', 'lastUpdated',
    'lowStockThreshold', 'criticalStockThreshold', 'stockCondition'
  ],
  Employees: [
    'id', 'uid', 'name', 'email', 'branchName', 'branchCode', 'role',
    'department', 'phone', 'status', 'authProvider', 'createdAt', 'lastLogin',
    'lastPasswordReset', 'resetRecoveryToken', 'recoveryNote', 'tempPassword',
    'picture', 'adminDbAccess', 'temporaryAdminClearanceJson'
  ],
  BranchRequests: [
    'id', 'branchName', 'branchCode', 'requesterName', 'requesterEmail',
    'requesterRole', 'requiredByDate', 'priority', 'purpose', 'itemsJson',
    'status', 'shippingStatus', 'courierName', 'trackingNumber',
    'estimatedDeliveryDate', 'shippedAt', 'deliveredAt', 'lastNotifiedAt',
    'notificationsJson', 'createdAt', 'updatedAt', 'hqNotes',
    'dispatchedToEmail', 'sentToEmailsJson'
  ],
  Inquiries: [
    'id', 'itemId', 'itemTitle', 'userEmail', 'userName', 'durationDays',
    'requestedUnits', 'startDate', 'totalAmount', 'status', 'createdAt', 'sentToAdminsJson'
  ],
  AuditLogs: [
    'id', 'itemId', 'itemTitle', 'previousStock', 'newStock', 'updatedBy', 'timestamp', 'reason'
  ]
};

// ============================================================================
// WEB APP ENTRYPOINT
// ============================================================================

function doGet(e) {
  getOrInitDb_();
  const params = (e && e.parameter) ? e.parameter : {};
  let template;
  try {
    template = HtmlService.createTemplateFromFile('index');
  } catch (_err) {
    template = HtmlService.createTemplateFromFile('Index');
  }
  template.initialView = params.view || 'catalog';
  template.initialAdminTab = params.tab || 'employees';
  template.appUrl = ScriptApp.getService().getUrl() || '';

  return template
    .evaluate()
    .setTitle('GELV INC Advertising | Supply Chain & Branch Portal')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Manual setup helper — run once from the Apps Script editor to initialize
 * the Google Sheets workbook, Drive JSON folder, and initial employee seeds.
 */
function setupGelvDatabase() {
  const ss = getOrInitDb_();
  const folder = getOrInitProvisionedFolder_();
  return {
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
    driveFolderId: folder.getId(),
    driveFolderUrl: folder.getUrl()
  };
}

// ============================================================================
// ROLE HIERARCHY & TEMPORARY CLEARANCE HELPERS
// ============================================================================

function getRoleTierRank_(role) {
  if (!role || typeof role !== 'string') return 0;
  const trimmed = role.trim();
  if (!trimmed) return 0;
  if (Object.prototype.hasOwnProperty.call(ROLE_HIERARCHY_RANK, trimmed)) {
    return ROLE_HIERARCHY_RANK[trimmed];
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('ceo') || lower.includes('chief executive')) return 5;
  if (lower.includes('operations manager')) return 4;
  if (lower.includes('manager')) return 3;
  if (lower.includes('admin')) return 2;
  if (lower.includes('supervisor') || lower.includes('sales executive')) return 1;
  return 0;
}

function hasActiveTempClearance_(clearance) {
  if (!clearance || !clearance.active || clearance.revokedAt) return false;
  const expiresMs = new Date(clearance.expiresAt).getTime();
  return Number.isFinite(expiresMs) && expiresMs > Date.now();
}

function hasAdminDbAccess_(role, temporaryClearance) {
  if (hasActiveTempClearance_(temporaryClearance)) return true;
  return getRoleTierRank_(role) >= ADMIN_DB_MINIMUM_RANK;
}

function hasEmployeeAdminAccess_(emp) {
  if (!emp) return false;
  return hasAdminDbAccess_(emp.role, emp.temporaryAdminClearance);
}

function getRoleAccessMeta_(role, temporaryClearance) {
  const rank = getRoleTierRank_(role);
  const roleHasAccess = rank >= ADMIN_DB_MINIMUM_RANK;
  const tempActive = hasActiveTempClearance_(temporaryClearance);
  const hasAccess = roleHasAccess || tempActive;

  if (rank >= 5) {
    return {
      hasAccess: true,
      isTemporary: false,
      rank: rank,
      tierLabel: 'Executive Tier',
      badgeText: 'Admin DB Access (CEO)'
    };
  }
  if (rank >= 3) {
    return {
      hasAccess: true,
      isTemporary: false,
      rank: rank,
      tierLabel: 'Management Tier',
      badgeText: 'Admin DB Access (Manager+)'
    };
  }
  if (rank >= 2) {
    return {
      hasAccess: true,
      isTemporary: false,
      rank: rank,
      tierLabel: 'Admin Tier',
      badgeText: 'Admin DB Access (Admin)'
    };
  }
  if (tempActive) {
    return {
      hasAccess: true,
      isTemporary: true,
      rank: 2,
      tierLabel: 'Trainee Admin (Temporary)',
      badgeText: 'Temp Admin Clearance'
    };
  }
  return {
    hasAccess: false,
    isTemporary: false,
    rank: rank,
    tierLabel: rank === 1 ? 'Supervisory / Sales Tier' : 'Branch Staff Tier',
    badgeText: 'No Admin DB Access'
  };
}

function resolveSessionContext_(sessionCtx) {
  const ctx = sessionCtx || {};
  const email = (ctx.email || '').toString().trim().toLowerCase();
  const isAdminSession = Boolean(ctx.isAdmin);
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const emp = email ? employees.find(function (e) { return (e.email || '').toLowerCase() === email; }) : null;

  const effectiveRole = emp ? emp.role : (ctx.role || '');
  const tempClearance = emp ? emp.temporaryAdminClearance : null;
  const tempActive = hasActiveTempClearance_(tempClearance);
  const permanentAdmin = Boolean(effectiveRole && getRoleTierRank_(effectiveRole) >= ADMIN_DB_MINIMUM_RANK);

  return {
    email: email,
    emp: emp,
    role: effectiveRole,
    branchCode: emp ? emp.branchCode : (ctx.branchCode || ''),
    branchName: emp ? emp.branchName : (ctx.branchName || ''),
    isAdminSession: isAdminSession,
    isTemporary: tempActive && !permanentAdmin,
    temporaryAdminClearance: tempActive ? tempClearance : null,
    canAccessAdminSubStrain: Boolean(
      (email && (permanentAdmin || tempActive)) ||
      (!email && isAdminSession)
    )
  };
}

function assertAdminSubStrain_(sessionCtx, requirePermanent) {
  const resolved = resolveSessionContext_(sessionCtx);
  if (!resolved.canAccessAdminSubStrain) {
    throw new Error(
      'Access denied: Admin Sub-Strain requires Admin Assistant/Executive, Branch/Operations Manager, CEO, or active Temporary Trainee Clearance.'
    );
  }
  if (requirePermanent && resolved.isTemporary) {
    throw new Error('Action restricted: Temporary Trainee Admin accounts cannot execute factory database resets.');
  }
  return resolved;
}

// ============================================================================
// GOOGLE SHEETS & GOOGLE DRIVE PERSISTENCE
// ============================================================================

function getOrInitDb_() {
  const props = PropertiesService.getScriptProperties();
  const existingId = props.getProperty(SPREADSHEET_PROP_KEY);
  let ss = null;

  if (existingId) {
    try {
      ss = SpreadsheetApp.openById(existingId);
    } catch (e) {
      ss = null;
    }
  }

  if (!ss) {
    try {
      ss = SpreadsheetApp.getActiveSpreadsheet();
    } catch (e) {
      ss = null;
    }
  }

  if (!ss) {
    ss = SpreadsheetApp.create('GELV INC Advertising - Supply Chain DB');
  }

  props.setProperty(SPREADSHEET_PROP_KEY, ss.getId());

  let initializedNewEmployees = false;
  let initializedNewRequests = false;

  Object.keys(SHEET_SCHEMAS).forEach(function (sheetName) {
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheet.appendRow(SHEET_SCHEMAS[sheetName]);
      sheet.setFrozenRows(1);
      if (sheetName === 'Employees') initializedNewEmployees = true;
      if (sheetName === 'BranchRequests') initializedNewRequests = true;
    } else if (sheet.getLastRow() === 0) {
      sheet.appendRow(SHEET_SCHEMAS[sheetName]);
      sheet.setFrozenRows(1);
      if (sheetName === 'Employees') initializedNewEmployees = true;
      if (sheetName === 'BranchRequests') initializedNewRequests = true;
    }
  });

  // Remove default empty "Sheet1" if our schema sheets are present
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1 && defaultSheet.getLastRow() <= 1) {
    try {
      ss.deleteSheet(defaultSheet);
    } catch (e) {}
  }

  if (initializedNewEmployees || readSheetObjects_('Employees').length === 0) {
    const seeds = getInitialEmployees_();
    writeSheetObjects_('Employees', seeds.map(serializeEmployee_));
    seeds.forEach(function (emp) {
      saveUserProvisioningJson_(emp, 'System Bootstrapping & Directory Initialization');
    });
  }

  if (initializedNewRequests || readSheetObjects_('BranchRequests').length === 0) {
    writeSheetObjects_('BranchRequests', getSeedBranchRequests_().map(serializeBranchRequest_));
  }

  return ss;
}

function getOrInitProvisionedFolder_() {
  const props = PropertiesService.getScriptProperties();
  const folderId = props.getProperty(DRIVE_FOLDER_PROP_KEY);
  if (folderId) {
    try {
      return DriveApp.getFolderById(folderId);
    } catch (e) {}
  }

  const matches = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  let folder = matches.hasNext() ? matches.next() : DriveApp.createFolder(DRIVE_FOLDER_NAME);
  props.setProperty(DRIVE_FOLDER_PROP_KEY, folder.getId());
  return folder;
}

function readSheetObjects_(sheetName) {
  const ss = getOrInitDb_();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const headers = SHEET_SCHEMAS[sheetName];
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values.map(function (row) {
    const obj = {};
    headers.forEach(function (key, idx) {
      obj[key] = row[idx];
    });
    return obj;
  });
}

function writeSheetObjects_(sheetName, objects) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getOrInitDb_();
    const sheet = ss.getSheetByName(sheetName);
    const headers = SHEET_SCHEMAS[sheetName];
    sheet.clearContents();
    const rows = [headers];
    objects.forEach(function (obj) {
      rows.push(headers.map(function (h) {
        const v = obj[h];
        return v === undefined || v === null ? '' : v;
      }));
    });
    sheet.getRange(1, 1, rows.length, headers.length).setValues(rows);
    sheet.setFrozenRows(1);
  } finally {
    lock.releaseLock();
  }
}

function safeJsonParse_(str, fallback) {
  if (!str) return fallback;
  if (typeof str !== 'string') return str;
  try {
    return JSON.parse(str);
  } catch (e) {
    return fallback;
  }
}

function getLowThreshold_(raw) {
  const n = Number(raw && raw.lowStockThreshold);
  return (raw && raw.lowStockThreshold !== '' && raw.lowStockThreshold !== undefined && Number.isFinite(n) && n >= 0)
    ? Math.floor(n)
    : 2;
}

function getCriticalThreshold_(raw, lowThreshold) {
  const low = typeof lowThreshold === 'number' ? lowThreshold : getLowThreshold_(raw);
  const n = Number(raw && raw.criticalStockThreshold);
  if (raw && raw.criticalStockThreshold !== '' && raw.criticalStockThreshold !== undefined && Number.isFinite(n) && n >= 0) {
    return Math.min(low, Math.floor(n));
  }
  if (low <= 0) return 0;
  if (low <= 2) return 1;
  return Math.max(1, Math.floor(low / 2));
}

function computeStockCondition_(stock, lowThreshold, criticalThreshold, overrideCondition) {
  const qty = Math.max(0, Number(stock) || 0);
  if (qty === 0) return 'Sold Out';
  if (overrideCondition === 'Critical Condition' && (lowThreshold === 0 || qty <= lowThreshold)) return 'Critical Condition';
  if (lowThreshold > 0 && qty <= criticalThreshold) return 'Critical Condition';
  if (lowThreshold > 0 && qty <= lowThreshold) return 'Needs Ordering';
  if (overrideCondition === 'Needs Ordering' && qty <= Math.max(lowThreshold, 1)) return 'Needs Ordering';
  return 'Available';
}

function computeItemStatus_(stock, lowThreshold) {
  const qty = Math.max(0, Number(stock) || 0);
  if (qty <= 0) return 'Sold Out';
  if (lowThreshold > 0 && qty <= lowThreshold) return 'Low Stock';
  return 'Available';
}

function hydrateInventoryItem_(raw) {
  const stock = Math.max(0, Number(raw.stock || 0));
  const lowThreshold = getLowThreshold_(raw);
  const criticalThreshold = getCriticalThreshold_(raw, lowThreshold);
  const condition = computeStockCondition_(stock, lowThreshold, criticalThreshold, raw.stockCondition);
  return {
    id: String(raw.id || ''),
    sku: String(raw.sku || ''),
    brand: String(raw.brand || ''),
    title: String(raw.title || ''),
    category: String(raw.category || 'Miscellaneous'),
    location: String(raw.location || ''),
    city: String(raw.city || ''),
    dimensions: String(raw.dimensions || ''),
    thickness: String(raw.thickness || ''),
    dailyImpressions: Number(raw.dailyImpressions || 0),
    dailyPrice: Number(raw.dailyPrice || 0),
    monthlyPrice: Number(raw.monthlyPrice || 0),
    unit: String(raw.unit || 'rolls'),
    stock: stock,
    lowStockThreshold: lowThreshold,
    criticalStockThreshold: criticalThreshold,
    stockCondition: condition,
    status: computeItemStatus_(stock, lowThreshold),
    imageUrl: String(raw.imageUrl || ''),
    description: String(raw.description || ''),
    specs: safeJsonParse_(raw.specsJson, {}),
    lastUpdated: String(raw.lastUpdated || new Date().toISOString())
  };
}

function serializeInventoryItem_(item) {
  const lowThreshold = getLowThreshold_(item);
  const criticalThreshold = getCriticalThreshold_(item, lowThreshold);
  const condition = computeStockCondition_(item.stock, lowThreshold, criticalThreshold, item.stockCondition);
  return {
    id: item.id,
    sku: item.sku || '',
    brand: item.brand || '',
    title: item.title,
    category: item.category,
    location: item.location || '',
    city: item.city || '',
    dimensions: item.dimensions || '',
    thickness: item.thickness || '',
    dailyImpressions: Number(item.dailyImpressions || 0),
    dailyPrice: Number(item.dailyPrice || 0),
    monthlyPrice: Number(item.monthlyPrice || 0),
    unit: item.unit || 'rolls',
    stock: Number(item.stock || 0),
    status: computeItemStatus_(item.stock, lowThreshold),
    imageUrl: item.imageUrl || '',
    description: item.description || '',
    specsJson: JSON.stringify(item.specs || {}),
    lastUpdated: item.lastUpdated || new Date().toISOString(),
    lowStockThreshold: lowThreshold,
    criticalStockThreshold: criticalThreshold,
    stockCondition: condition
  };
}

function hydrateEmployee_(raw) {
  const tempClearance = safeJsonParse_(raw.temporaryAdminClearanceJson, null);
  const emp = {
    id: String(raw.id || ''),
    uid: String(raw.uid || ''),
    name: String(raw.name || ''),
    email: String(raw.email || ''),
    branchName: String(raw.branchName || ''),
    branchCode: String(raw.branchCode || ''),
    role: String(raw.role || 'Graphic Artist'),
    department: String(raw.department || 'Operations'),
    phone: String(raw.phone || ''),
    status: String(raw.status || 'Active'),
    authProvider: String(raw.authProvider || 'password'),
    createdAt: String(raw.createdAt || ''),
    lastLogin: String(raw.lastLogin || ''),
    lastPasswordReset: String(raw.lastPasswordReset || ''),
    resetRecoveryToken: String(raw.resetRecoveryToken || ''),
    recoveryNote: String(raw.recoveryNote || ''),
    tempPassword: String(raw.tempPassword || ''),
    picture: String(raw.picture || ''),
    temporaryAdminClearance: tempClearance
  };
  emp.adminDbAccess = hasEmployeeAdminAccess_(emp);
  return emp;
}

function serializeEmployee_(emp) {
  return {
    id: emp.id,
    uid: emp.uid || '',
    name: emp.name,
    email: emp.email,
    branchName: emp.branchName,
    branchCode: emp.branchCode,
    role: emp.role,
    department: emp.department || 'Operations',
    phone: emp.phone || '',
    status: emp.status || 'Active',
    authProvider: emp.authProvider || 'password',
    createdAt: emp.createdAt || new Date().toISOString(),
    lastLogin: emp.lastLogin || '',
    lastPasswordReset: emp.lastPasswordReset || '',
    resetRecoveryToken: emp.resetRecoveryToken || '',
    recoveryNote: emp.recoveryNote || '',
    tempPassword: emp.tempPassword || '',
    picture: emp.picture || '',
    adminDbAccess: hasEmployeeAdminAccess_(emp),
    temporaryAdminClearanceJson: emp.temporaryAdminClearance ? JSON.stringify(emp.temporaryAdminClearance) : ''
  };
}

function hydrateBranchRequest_(raw) {
  return {
    id: String(raw.id || ''),
    branchName: String(raw.branchName || ''),
    branchCode: String(raw.branchCode || ''),
    requesterName: String(raw.requesterName || ''),
    requesterEmail: String(raw.requesterEmail || ''),
    requesterRole: String(raw.requesterRole || ''),
    requiredByDate: String(raw.requiredByDate || ''),
    priority: String(raw.priority || 'Normal'),
    purpose: String(raw.purpose || ''),
    items: safeJsonParse_(raw.itemsJson, []),
    status: String(raw.status || 'Pending HQ Review'),
    shippingStatus: String(raw.shippingStatus || ''),
    courierName: String(raw.courierName || ''),
    trackingNumber: String(raw.trackingNumber || ''),
    estimatedDeliveryDate: String(raw.estimatedDeliveryDate || ''),
    shippedAt: String(raw.shippedAt || ''),
    deliveredAt: String(raw.deliveredAt || ''),
    lastNotifiedAt: String(raw.lastNotifiedAt || ''),
    notifications: safeJsonParse_(raw.notificationsJson, []),
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
    hqNotes: String(raw.hqNotes || ''),
    dispatchedToEmail: String(raw.dispatchedToEmail || HQ_TARGET_EMAIL),
    sentToEmails: safeJsonParse_(raw.sentToEmailsJson, [HQ_TARGET_EMAIL])
  };
}

function serializeBranchRequest_(reqObj) {
  return {
    id: reqObj.id,
    branchName: reqObj.branchName,
    branchCode: reqObj.branchCode,
    requesterName: reqObj.requesterName,
    requesterEmail: reqObj.requesterEmail,
    requesterRole: reqObj.requesterRole || 'Branch Staff',
    requiredByDate: reqObj.requiredByDate || '',
    priority: reqObj.priority || 'Normal',
    purpose: reqObj.purpose || '',
    itemsJson: JSON.stringify(reqObj.items || []),
    status: reqObj.status || 'Pending HQ Review',
    shippingStatus: reqObj.shippingStatus || '',
    courierName: reqObj.courierName || '',
    trackingNumber: reqObj.trackingNumber || '',
    estimatedDeliveryDate: reqObj.estimatedDeliveryDate || '',
    shippedAt: reqObj.shippedAt || '',
    deliveredAt: reqObj.deliveredAt || '',
    lastNotifiedAt: reqObj.lastNotifiedAt || '',
    notificationsJson: JSON.stringify(reqObj.notifications || []),
    createdAt: reqObj.createdAt || new Date().toISOString(),
    updatedAt: reqObj.updatedAt || new Date().toISOString(),
    hqNotes: reqObj.hqNotes || '',
    dispatchedToEmail: reqObj.dispatchedToEmail || HQ_TARGET_EMAIL,
    sentToEmailsJson: JSON.stringify(reqObj.sentToEmails || [HQ_TARGET_EMAIL])
  };
}

/**
 * Automatically creates/updates an individual .json file in Google Drive
 * whenever an employee is provisioned, updated, or assigned temporary clearance.
 */
function saveUserProvisioningJson_(emp, provisionedBy) {
  try {
    const folder = getOrInitProvisionedFolder_();
    const sanitizedEmail = (emp.email || 'user').replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
    const filename = (emp.id || 'EMP-USER') + '_' + sanitizedEmail + '.json';

    const payload = {
      provisionId: 'PROV-' + String(Date.now()).slice(-6),
      employeeId: emp.id,
      uid: emp.uid || '',
      name: emp.name,
      email: emp.email,
      branchName: emp.branchName,
      branchCode: emp.branchCode,
      role: emp.role,
      adminDbAccess: hasEmployeeAdminAccess_(emp),
      temporaryAdminClearance: emp.temporaryAdminClearance || null,
      department: emp.department || 'Operations',
      phone: emp.phone || '',
      status: emp.status || 'Active',
      authProvider: emp.authProvider || 'password',
      tempPassword: emp.tempPassword || '',
      recoveryNote: emp.recoveryNote || '',
      createdAt: emp.createdAt || new Date().toISOString(),
      provisionedAt: new Date().toISOString(),
      provisionedBy: provisionedBy || 'HQ Administrator',
      lastLogin: emp.lastLogin || null,
      lastPasswordReset: emp.lastPasswordReset || null,
      resetRecoveryToken: emp.resetRecoveryToken || null,
      fileName: filename,
      metadata: {
        organization: 'GELV INC Advertising',
        system: 'Enterprise Employee Provisioning Engine (Google Apps Script)',
        version: '2026.1-GAS',
        exportTimestamp: new Date().toISOString()
      }
    };

    const jsonStr = JSON.stringify(payload, null, 2);
    const existing = folder.getFilesByName(filename);
    if (existing.hasNext()) {
      const file = existing.next();
      file.setContent(jsonStr);
      while (existing.hasNext()) {
        existing.next().setTrashed(true);
      }
    } else {
      folder.createFile(filename, jsonStr, MimeType.PLAIN_TEXT);
    }
    return { filename: filename, payload: payload };
  } catch (err) {
    Logger.log('Drive JSON provisioning error: ' + err);
    return { filename: '', payload: null };
  }
}

function appendAuditLog_(entry) {
  const logs = readSheetObjects_('AuditLogs');
  logs.unshift({
    id: entry.id || ('log-' + Date.now() + '-' + Math.floor(Math.random() * 1000)),
    itemId: entry.itemId || '',
    itemTitle: entry.itemTitle || '',
    previousStock: Number(entry.previousStock || 0),
    newStock: Number(entry.newStock || 0),
    updatedBy: entry.updatedBy || 'System',
    timestamp: entry.timestamp || new Date().toISOString(),
    reason: entry.reason || ''
  });
  writeSheetObjects_('AuditLogs', logs.slice(0, 500));
}

// ============================================================================
// CLIENT-CALLABLE API FUNCTIONS (google.script.run)
// ============================================================================

function apiBootstrapApp(sessionCtx) {
  getOrInitDb_();
  let activeGoogleEmail = '';
  try {
    activeGoogleEmail = Session.getActiveUser().getEmail() || '';
  } catch (e) {}

  const inventory = readSheetObjects_('Inventory').map(hydrateInventoryItem_);
  const ctx = resolveSessionContext_(sessionCtx);

  return {
    success: true,
    branches: OFFICIAL_BRANCHES,
    roles: COMPANY_ROLES,
    categories: VALID_CATEGORIES,
    hqTargetEmail: HQ_TARGET_EMAIL,
    activeGoogleEmail: activeGoogleEmail,
    inventory: inventory,
    resolvedSession: ctx.emp ? {
      id: ctx.emp.id,
      name: ctx.emp.name,
      email: ctx.emp.email,
      branchName: ctx.emp.branchName,
      branchCode: ctx.emp.branchCode,
      role: ctx.emp.role,
      status: ctx.emp.status,
      department: ctx.emp.department,
      phone: ctx.emp.phone,
      adminDbAccess: hasEmployeeAdminAccess_(ctx.emp),
      temporaryAdminClearance: hasActiveTempClearance_(ctx.emp.temporaryAdminClearance)
        ? ctx.emp.temporaryAdminClearance
        : null
    } : null
  };
}

// --- Authentication & Auto-Provisioning ---

function apiLoginWithCredentials(email, password) {
  if (!email || !password) {
    return { success: false, error: 'Email and password are required.' };
  }
  const normalized = String(email).toLowerCase().trim();
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const idx = employees.findIndex(function (e) { return (e.email || '').toLowerCase() === normalized; });

  if (idx === -1) {
    return { success: false, error: 'No corporate account found for ' + email };
  }
  const emp = employees[idx];
  if (emp.status === 'Locked' || emp.status === 'Suspended') {
    return { success: false, error: 'Account access is currently ' + emp.status + '. Please contact HQ Admin.' };
  }

  const valid = emp.tempPassword
    ? emp.tempPassword === password
    : (password === 'gelvinc2026' || password === 'password123' || password.length >= 6);

  if (!valid) {
    return { success: false, error: 'Incorrect corporate password.' };
  }

  emp.lastLogin = new Date().toISOString();
  emp.adminDbAccess = hasEmployeeAdminAccess_(emp);
  employees[idx] = emp;
  writeSheetObjects_('Employees', employees.map(serializeEmployee_));
  saveUserProvisioningJson_(emp, 'Corporate Login Activity');

  return { success: true, data: sanitizeEmployeeForClient_(emp) };
}

function apiSignUpOrSyncUser(profile) {
  if (!profile || !profile.email) {
    return { success: false, error: 'Email is required to register.' };
  }
  const normalized = String(profile.email).toLowerCase().trim();
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const idx = employees.findIndex(function (e) { return (e.email || '').toLowerCase() === normalized; });

  if (idx !== -1) {
    const existing = employees[idx];
    if (existing.status === 'Locked' || existing.status === 'Suspended') {
      return { success: false, error: 'Account access is currently ' + existing.status + '.' };
    }
    existing.lastLogin = new Date().toISOString();
    if (profile.name && !existing.name) existing.name = profile.name;
    if (profile.picture) existing.picture = profile.picture;
    existing.adminDbAccess = hasEmployeeAdminAccess_(existing);
    employees[idx] = existing;
    writeSheetObjects_('Employees', employees.map(serializeEmployee_));
    saveUserProvisioningJson_(existing, 'Google / Portal Sign-In Sync');
    return { success: true, isNew: false, data: sanitizeEmployeeForClient_(existing) };
  }

  const branchName = profile.branchName || OFFICIAL_BRANCHES[0].name;
  const matchedBranch = OFFICIAL_BRANCHES.find(function (b) { return b.name === branchName; });
  const newEmp = {
    id: 'EMP-' + String(Date.now()).slice(-4),
    uid: profile.uid || ('uid-' + Date.now()),
    name: profile.name || normalized.split('@')[0],
    email: normalized,
    branchName: branchName,
    branchCode: profile.branchCode || (matchedBranch ? matchedBranch.code : 'GELV-01'),
    role: profile.role || 'Graphic Artist',
    department: 'Branch Operations',
    phone: profile.phone || '',
    status: 'Active',
    authProvider: profile.authProvider || 'password',
    tempPassword: profile.password || 'Tokikaze@1',
    createdAt: new Date().toISOString(),
    lastLogin: new Date().toISOString(),
    picture: profile.picture || '',
    recoveryNote: 'Self-registered via GELV Portal',
    temporaryAdminClearance: null
  };
  newEmp.adminDbAccess = hasEmployeeAdminAccess_(newEmp);

  employees.push(newEmp);
  writeSheetObjects_('Employees', employees.map(serializeEmployee_));
  const prov = saveUserProvisioningJson_(newEmp, 'Self-Registration Auto-Provisioning');

  appendAuditLog_({
    itemId: newEmp.id,
    itemTitle: 'New User Provisioned: ' + newEmp.name,
    updatedBy: newEmp.email,
    reason: 'Account registered and Drive JSON generated (' + prov.filename + ')'
  });

  return { success: true, isNew: true, provisionedFile: prov.filename, data: sanitizeEmployeeForClient_(newEmp) };
}

function apiVerifyAdminPasscode(passcode, sessionCtx) {
  const expected = PropertiesService.getScriptProperties().getProperty('GELV_ADMIN_PASSCODE') || DEFAULT_ADMIN_PASSCODE;
  if (String(passcode || '').trim() !== expected) {
    return { success: false, error: 'Invalid HQ administrator passcode.' };
  }

  const ctx = resolveSessionContext_(sessionCtx);
  if (ctx.email && !ctx.canAccessAdminSubStrain) {
    return {
      success: false,
      error: 'Role "' + (ctx.role || 'Branch Staff') + '" does not have Admin DB clearance. Required: Admin, Manager, CEO, or active Temporary Trainee Clearance.'
    };
  }
  return { success: true, subStrain: apiGetAdminSubStrainStatus(Object.assign({}, sessionCtx, { isAdmin: true })) };
}

function apiGetAdminSubStrainStatus(sessionCtx) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const rank = ctx.isTemporary ? 2 : getRoleTierRank_(ctx.role || 'Operations Manager');
  return {
    success: true,
    subStrainActive: true,
    role: ctx.role || 'HQ Admin Passcode Session',
    isTemporary: ctx.isTemporary,
    temporaryAdminClearance: ctx.temporaryAdminClearance,
    tierLabel: ctx.isTemporary
      ? 'Trainee Admin (Temporary)'
      : rank >= 5
      ? 'Executive Tier'
      : rank >= 3
      ? 'Management Tier'
      : 'Admin Tier',
    clearanceRank: rank,
    permissions: {
      viewAllRequisitions: true,
      manageEmployees: true,
      manageInventory: true,
      resetDatabase: !ctx.isTemporary,
      recoverAccounts: true
    }
  };
}

function sanitizeEmployeeForClient_(emp) {
  const copy = Object.assign({}, emp);
  delete copy.tempPassword;
  copy.adminDbAccess = hasEmployeeAdminAccess_(emp);
  if (copy.temporaryAdminClearance && !hasActiveTempClearance_(copy.temporaryAdminClearance)) {
    copy.temporaryAdminClearance = Object.assign({}, copy.temporaryAdminClearance, { active: false });
  }
  return copy;
}

// --- Inventory & Inquiries ---

function apiGetInventory(filters) {
  const f = filters || {};
  let list = readSheetObjects_('Inventory').map(hydrateInventoryItem_);
  if (f.search) {
    const q = String(f.search).toLowerCase();
    list = list.filter(function (i) {
      return (i.title || '').toLowerCase().includes(q) ||
        (i.sku || '').toLowerCase().includes(q) ||
        (i.brand || '').toLowerCase().includes(q) ||
        (i.category || '').toLowerCase().includes(q) ||
        (i.description || '').toLowerCase().includes(q);
    });
  }
  if (f.category && f.category !== 'All') {
    list = list.filter(function (i) { return i.category === f.category; });
  }
  if (f.inStockOnly) {
    list = list.filter(function (i) { return i.stock > 0; });
  }
  return { success: true, data: list };
}

function apiSubmitInquiry(payload) {
  const items = readSheetObjects_('Inventory').map(hydrateInventoryItem_);
  const idx = items.findIndex(function (i) { return i.id === payload.itemId; });
  if (idx === -1) return { success: false, error: 'Inventory item not found.' };

  const item = items[idx];
  const qty = Number(payload.requestedUnits || 1);
  if (item.stock < qty) {
    return { success: false, error: 'Insufficient stock. Only ' + item.stock + ' available.' };
  }

  const prevStock = item.stock;
  item.stock = item.stock - qty;
  item.status = item.stock === 0 ? 'Sold Out' : item.stock <= 2 ? 'Low Stock' : 'Available';
  item.lastUpdated = new Date().toISOString();
  items[idx] = item;
  writeSheetObjects_('Inventory', items.map(serializeInventoryItem_));

  const inquiries = readSheetObjects_('Inquiries');
  const inq = {
    id: 'inq-' + Date.now(),
    itemId: item.id,
    itemTitle: item.title,
    userEmail: payload.userEmail,
    userName: payload.userName || 'Portal User',
    durationDays: Number(payload.durationDays || 1),
    requestedUnits: qty,
    startDate: payload.startDate || new Date().toISOString().split('T')[0],
    totalAmount: Number(item.dailyPrice || 0) * Number(payload.durationDays || 1) * qty,
    status: 'Confirmed',
    createdAt: new Date().toISOString(),
    sentToAdminsJson: JSON.stringify([HQ_TARGET_EMAIL, 'JYS@gelvinc.com'])
  };
  inquiries.unshift(inq);
  writeSheetObjects_('Inquiries', inquiries);

  appendAuditLog_({
    itemId: item.id,
    itemTitle: item.title,
    previousStock: prevStock,
    newStock: item.stock,
    updatedBy: 'User (' + payload.userEmail + ')',
    reason: 'Stock hold reservation submitted'
  });

  return { success: true, data: inq };
}

function apiAdminAddItem(sessionCtx, newItemData) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  if (!newItemData || !newItemData.title || !newItemData.category) {
    return { success: false, error: 'Title and category are required.' };
  }
  if (VALID_CATEGORIES.indexOf(newItemData.category) === -1) {
    return { success: false, error: 'Invalid category: ' + newItemData.category };
  }

  const items = readSheetObjects_('Inventory').map(hydrateInventoryItem_);
  const normSku = newItemData.sku ? String(newItemData.sku).trim().toUpperCase() : '';
  if (normSku) {
    const dupExisting = items.find(function (i) {
      return i.sku && String(i.sku).trim().toUpperCase() === normSku;
    });
    if (dupExisting) {
      appendAuditLog_({
        itemId: 'discarded-' + Date.now(),
        itemTitle: String(newItemData.title).trim() + ' (Auto-Deleted Duplicate SKU)',
        previousStock: 0,
        newStock: 0,
        updatedBy: ctx.email || 'System Duplicate-SKU Guard',
        reason: "Auto-deleted new entry — SKU '" + normSku + "' already exists for '" + dupExisting.title + "'"
      });
      return {
        success: false,
        duplicateSku: true,
        error: "New entry deleted: SKU '" + normSku + "' already exists for '" + dupExisting.title + "'."
      };
    }
  }
  const stockNum = Math.max(0, Number(newItemData.stock || 0));
  const lowThresh = getLowThreshold_(newItemData);
  const critThresh = getCriticalThreshold_(newItemData, lowThresh);
  const item = {
    id: 'item-' + Date.now(),
    sku: normSku,
    brand: newItemData.brand ? String(newItemData.brand).trim() : '',
    title: String(newItemData.title).trim(),
    category: newItemData.category,
    location: newItemData.location ? String(newItemData.location).trim() : '',
    city: newItemData.city ? String(newItemData.city).trim() : '',
    dimensions: newItemData.dimensions ? String(newItemData.dimensions).trim() : '',
    thickness: newItemData.thickness ? String(newItemData.thickness).trim() : '',
    dailyImpressions: Number(newItemData.dailyImpressions || 0),
    dailyPrice: Number(newItemData.dailyPrice || 0),
    monthlyPrice: Number(newItemData.monthlyPrice || 0),
    unit: newItemData.unit ? String(newItemData.unit).trim() : 'rolls',
    stock: stockNum,
    lowStockThreshold: lowThresh,
    criticalStockThreshold: critThresh,
    stockCondition: computeStockCondition_(stockNum, lowThresh, critThresh),
    status: computeItemStatus_(stockNum, lowThresh),
    imageUrl: newItemData.imageUrl || 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?w=800&q=80',
    description: newItemData.description || '',
    specs: newItemData.specs || {},
    lastUpdated: new Date().toISOString()
  };

  items.unshift(item);
  writeSheetObjects_('Inventory', items.map(serializeInventoryItem_));
  appendAuditLog_({
    itemId: item.id,
    itemTitle: item.title,
    previousStock: 0,
    newStock: stockNum,
    updatedBy: ctx.email || 'Admin Console',
    reason: 'Added new material asset (' + item.category + ', Low <= ' + lowThresh + ')'
  });

  return { success: true, data: item };
}

function apiAdminUpdateStock(sessionCtx, itemId, newStock, reason, thresholds) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const stockNum = Number(newStock);
  if (!Number.isFinite(stockNum) || stockNum < 0) {
    return { success: false, error: 'Valid non-negative stock quantity required.' };
  }
  const items = readSheetObjects_('Inventory').map(hydrateInventoryItem_);
  const idx = items.findIndex(function (i) { return i.id === itemId; });
  if (idx === -1) return { success: false, error: 'Inventory item not found.' };

  const item = items[idx];
  const prev = item.stock;
  const lowThresh = (thresholds && thresholds.lowStockThreshold !== undefined)
    ? getLowThreshold_(thresholds)
    : getLowThreshold_(item);
  const critThresh = (thresholds && thresholds.criticalStockThreshold !== undefined)
    ? getCriticalThreshold_(thresholds, lowThresh)
    : getCriticalThreshold_(item, lowThresh);

  item.stock = Math.floor(stockNum);
  item.lowStockThreshold = lowThresh;
  item.criticalStockThreshold = critThresh;
  item.stockCondition = computeStockCondition_(item.stock, lowThresh, critThresh);
  item.status = computeItemStatus_(item.stock, lowThresh);
  item.lastUpdated = new Date().toISOString();
  items[idx] = item;

  writeSheetObjects_('Inventory', items.map(serializeInventoryItem_));
  appendAuditLog_({
    itemId: item.id,
    itemTitle: item.title,
    previousStock: prev,
    newStock: item.stock,
    updatedBy: ctx.email || 'Admin Console',
    reason: reason || 'Manual stock adjustment'
  });

  return { success: true, data: item };
}

function apiAdminBulkCsvImport(sessionCtx, payload) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const rows = (payload && Array.isArray(payload.rows)) ? payload.rows : [];
  const createMissing = !payload || payload.createMissing !== false;
  const sourceFileName = (payload && payload.sourceFileName) || 'csv_import.csv';

  if (rows.length === 0) {
    return { success: false, error: 'No CSV rows provided.' };
  }

  const items = readSheetObjects_('Inventory').map(hydrateInventoryItem_);
  const now = new Date().toISOString();
  let updated = 0;
  let created = 0;
  let duplicatesRemoved = 0;
  let needsOrdering = 0;
  let critical = 0;

  rows.forEach(function (row, idx) {
    const productName = String(row.productName || row.title || '').trim();
    if (!productName) return;
    const rawSku = row.sku ? String(row.sku).trim().toUpperCase() : '';
    const stockNum = Math.max(0, Math.floor(Number(row.stock || 0)));
    const lowThresh = getLowThreshold_(row);
    const critThresh = getCriticalThreshold_(row, lowThresh);
    const condition = computeStockCondition_(stockNum, lowThresh, critThresh, row.condition);
    const status = computeItemStatus_(stockNum, lowThresh);

    if (condition === 'Critical Condition' || condition === 'Sold Out') critical++;
    else if (condition === 'Needs Ordering') needsOrdering++;

    let matchIdx = -1;
    if (rawSku) {
      matchIdx = items.findIndex(function (i) { return (i.sku || '').toUpperCase() === rawSku; });
    }
    if (matchIdx === -1) {
      const lowerName = productName.toLowerCase();
      matchIdx = items.findIndex(function (i) { return (i.title || '').trim().toLowerCase() === lowerName; });
    }

    if (matchIdx !== -1) {
      const existing = items[matchIdx];
      const prevStock = existing.stock;
      existing.stock = stockNum;
      existing.lowStockThreshold = lowThresh;
      existing.criticalStockThreshold = critThresh;
      existing.stockCondition = condition;
      existing.status = status;
      if (rawSku) existing.sku = rawSku;
      if (row.brand) existing.brand = String(row.brand).trim();
      if (row.category && VALID_CATEGORIES.indexOf(row.category) !== -1) existing.category = row.category;
      if (row.unit) existing.unit = String(row.unit).trim();
      if (row.description) existing.description = String(row.description).trim();
      existing.lastUpdated = now;
      items[matchIdx] = existing;
      updated++;

      appendAuditLog_({
        itemId: existing.id,
        itemTitle: existing.title,
        previousStock: prevStock,
        newStock: stockNum,
        updatedBy: ctx.email || 'Admin Console',
        reason: 'CSV Stock Import (' + sourceFileName + ') • Low <= ' + lowThresh
      });
    } else if (createMissing) {
      const dupInBatch = rawSku
        ? items.find(function (i) { return (i.sku || '').trim().toUpperCase() === rawSku; })
        : null;
      if (dupInBatch) {
        duplicatesRemoved++;
        appendAuditLog_({
          itemId: 'discarded-csv-' + Date.now() + '-' + idx,
          itemTitle: productName + ' (Auto-Deleted Duplicate SKU)',
          previousStock: 0,
          newStock: 0,
          updatedBy: ctx.email || 'System Duplicate-SKU Guard',
          reason: "Auto-deleted new CSV entry — SKU '" + rawSku + "' already exists for '" + dupInBatch.title + "'"
        });
        return;
      }
      const cat = (row.category && VALID_CATEGORIES.indexOf(row.category) !== -1) ? row.category : 'Miscellaneous';
      const newItem = {
        id: 'item-csv-' + Date.now() + '-' + idx,
        sku: rawSku,
        brand: row.brand ? String(row.brand).trim() : '',
        title: productName,
        category: cat,
        location: '',
        city: '',
        dimensions: '',
        thickness: '',
        dailyImpressions: 100000,
        dailyPrice: 0,
        monthlyPrice: 0,
        unit: row.unit ? String(row.unit).trim() : 'rolls',
        stock: stockNum,
        lowStockThreshold: lowThresh,
        criticalStockThreshold: critThresh,
        stockCondition: condition,
        status: status,
        imageUrl: 'https://images.unsplash.com/photo-1506146332389-18140dc7b2fb?auto=format&fit=crop&w=1200&q=80',
        description: row.description ? String(row.description).trim() : ('Imported via CSV (' + sourceFileName + ')'),
        specs: {},
        lastUpdated: now
      };
      items.unshift(newItem);
      created++;

      appendAuditLog_({
        itemId: newItem.id,
        itemTitle: newItem.title,
        previousStock: 0,
        newStock: stockNum,
        updatedBy: ctx.email || 'Admin Console',
        reason: 'CSV Created Material (' + sourceFileName + ') • Low <= ' + lowThresh
      });
    }
  });

  writeSheetObjects_('Inventory', items.map(serializeInventoryItem_));
  return {
    success: true,
    updated: updated,
    created: created,
    duplicatesRemoved: duplicatesRemoved,
    needsOrdering: needsOrdering,
    critical: critical
  };
}

function apiAdminDeleteItem(sessionCtx, itemId) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const items = readSheetObjects_('Inventory').map(hydrateInventoryItem_);
  const idx = items.findIndex(function (i) { return i.id === itemId; });
  if (idx === -1) return { success: false, error: 'Inventory item not found.' };

  const removed = items.splice(idx, 1)[0];
  writeSheetObjects_('Inventory', items.map(serializeInventoryItem_));
  appendAuditLog_({
    itemId: removed.id,
    itemTitle: removed.title + ' (Deleted)',
    previousStock: removed.stock,
    newStock: 0,
    updatedBy: ctx.email || 'Admin Console',
    reason: 'Deleted inventory item'
  });

  return { success: true, data: removed };
}

function apiAdminResetDatabase(sessionCtx) {
  const ctx = assertAdminSubStrain_(sessionCtx, true);
  writeSheetObjects_('Inventory', []);
  appendAuditLog_({
    itemId: 'ALL',
    itemTitle: 'Database Factory Reset',
    previousStock: 0,
    newStock: 0,
    updatedBy: ctx.email || 'HQ Admin',
    reason: 'Reset inventory catalog to clean baseline'
  });
  return { success: true, message: 'Database reset completed.' };
}

function apiAdminGetAuditLogs(sessionCtx) {
  assertAdminSubStrain_(sessionCtx, false);
  return { success: true, data: readSheetObjects_('AuditLogs') };
}

// --- Branch Requisition Tracker (Strict Branch Isolation + Admin/Trainee Override) ---

function apiGetBranchRequests(sessionCtx, filters) {
  const ctx = resolveSessionContext_(sessionCtx);
  const canViewAll = Boolean(
    (ctx.role && hasAdminDbAccess_(ctx.role, ctx.temporaryAdminClearance)) ||
    (ctx.emp && hasEmployeeAdminAccess_(ctx.emp)) ||
    (!ctx.email && !ctx.role && ctx.isAdminSession)
  );

  let list = readSheetObjects_('BranchRequests').map(hydrateBranchRequest_);
  const f = filters || {};

  if (!canViewAll) {
    if (!ctx.branchCode && !ctx.branchName) {
      return { success: true, scope: 'unauthenticated', count: 0, data: [] };
    }
    list = list.filter(function (r) {
      const codeMatch = ctx.branchCode && r.branchCode.toLowerCase() === ctx.branchCode.toLowerCase();
      const nameMatch = ctx.branchName && r.branchName.toLowerCase() === ctx.branchName.toLowerCase();
      return Boolean(codeMatch || nameMatch);
    });
  } else {
    if (f.branchCode && f.branchCode !== 'All') {
      list = list.filter(function (r) { return r.branchCode.toLowerCase() === String(f.branchCode).toLowerCase(); });
    }
  }

  if (f.status && f.status !== 'All') {
    list = list.filter(function (r) { return r.status === f.status; });
  }

  return {
    success: true,
    scope: canViewAll ? 'all' : 'branch',
    count: list.length,
    data: list
  };
}

function escapeHtmlGas_(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildBranchRequisitionHtml_(req) {
  const items = Array.isArray(req.items) ? req.items : [];
  const totalQty = items.reduce(function (sum, it) {
    return sum + (Number(it.requestedQuantity) || 0);
  }, 0);

  const rowsHtml = items.map(function (it, idx) {
    const qty = Number(it.requestedQuantity) || 0;
    const brandSku = it.brand || it.itemId || 'Standard';
    return '<tr>' +
      '<td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:11px;">' + (idx + 1) + '</td>' +
      '<td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:11px;font-weight:bold;">' + escapeHtmlGas_(it.itemTitle || 'Material Item') + '</td>' +
      '<td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;color:#334155;font-size:11px;">' + escapeHtmlGas_(it.category || 'General') + '</td>' +
      '<td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:11px;">' + escapeHtmlGas_(brandSku) + '</td>' +
      '<td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:11px;font-weight:bold;text-align:right;">' + qty + '</td>' +
      '</tr>';
  }).join('');

  const reqTargetsDisplay = req.dispatchedToEmail || resolveHqTargetEmails_(req.requesterEmail).join(', ');
  return '<!DOCTYPE html><html><head><meta charset="utf-8" /></head>' +
    '<body style="font-family:Helvetica,Arial,sans-serif;color:#0f172a;margin:0;padding:20px;">' +
    '<div style="background:#0f172a;color:#ffffff;padding:18px 20px;border-radius:8px;">' +
      '<div style="font-size:18px;font-weight:bold;letter-spacing:0.3px;">GELV INC ADVERTISING — SUPPLY REQUISITION</div>' +
      '<div style="font-size:11px;color:#93c5fd;margin-top:4px;">Branch Supply Chain &amp; Inventory Dispatch Slip | HQ Target(s): ' + escapeHtmlGas_(reqTargetsDisplay) + '</div>' +
      '<div style="font-size:10px;color:#cbd5e1;margin-top:4px;">ID: ' + escapeHtmlGas_(req.id) + ' | Priority: ' + escapeHtmlGas_(req.priority || 'Normal') + ' | Required By: ' + escapeHtmlGas_(req.requiredByDate || 'N/A') + '</div>' +
    '</div>' +
    '<table style="width:100%;border-collapse:collapse;margin-top:14px;background:#f8fafc;border:1px solid #cbd5e1;">' +
      '<tr>' +
        '<td style="padding:10px 12px;vertical-align:top;width:55%;">' +
          '<div style="font-size:9px;font-weight:bold;color:#475569;text-transform:uppercase;">Requesting Branch</div>' +
          '<div style="font-size:13px;font-weight:bold;color:#0f172a;margin-top:3px;">' + escapeHtmlGas_(req.branchName) + ' (' + escapeHtmlGas_(req.branchCode || 'BR') + ')</div>' +
          '<div style="font-size:11px;color:#334155;margin-top:3px;">Requester: ' + escapeHtmlGas_(req.requesterName) + ' (' + escapeHtmlGas_(req.requesterRole || 'Branch Staff') + ')</div>' +
          '<div style="font-size:11px;color:#334155;margin-top:2px;">Email: ' + escapeHtmlGas_(req.requesterEmail) + '</div>' +
        '</td>' +
        '<td style="padding:10px 12px;vertical-align:top;width:45%;border-left:1px solid #cbd5e1;">' +
          '<div style="font-size:9px;font-weight:bold;color:#475569;text-transform:uppercase;">Dispatch Summary</div>' +
          '<div style="font-size:11px;color:#334155;margin-top:4px;">Status: <strong>' + escapeHtmlGas_(req.status || 'Pending HQ Review') + '</strong></div>' +
          '<div style="font-size:11px;color:#334155;margin-top:2px;">Total Line Items: <strong>' + items.length + '</strong></div>' +
          '<div style="font-size:11px;color:#334155;margin-top:2px;">Total Requested Qty: <strong>' + totalQty + '</strong></div>' +
          '<div style="font-size:10px;color:#64748b;margin-top:2px;">Created: ' + escapeHtmlGas_(String(req.createdAt || '').split('T')[0] || new Date().toISOString().split('T')[0]) + '</div>' +
        '</td>' +
      '</tr>' +
    '</table>' +
    '<div style="margin-top:12px;padding:10px 12px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px;">' +
      '<div style="font-size:9px;font-weight:bold;color:#475569;text-transform:uppercase;">Requisition Purpose &amp; Campaign Notes</div>' +
      '<div style="font-size:11px;color:#0f172a;margin-top:4px;">' + escapeHtmlGas_(req.purpose || 'Branch inventory replenishment') + '</div>' +
    '</div>' +
    '<table style="width:100%;border-collapse:collapse;margin-top:14px;border:1px solid #cbd5e1;">' +
      '<thead>' +
        '<tr style="background:#1e40af;color:#ffffff;text-align:left;">' +
          '<th style="padding:8px;font-size:10px;">#</th>' +
          '<th style="padding:8px;font-size:10px;">MATERIAL DESCRIPTION</th>' +
          '<th style="padding:8px;font-size:10px;">CATEGORY</th>' +
          '<th style="padding:8px;font-size:10px;">BRAND / SKU</th>' +
          '<th style="padding:8px;font-size:10px;text-align:right;">QTY</th>' +
        '</tr>' +
      '</thead>' +
      '<tbody>' + rowsHtml + '</tbody>' +
    '</table>' +
    '<div style="margin-top:18px;font-size:9px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:8px;">' +
      'GELV INC Advertising Supply Chain Portal &bull; Official Branch Requisition Form (' + escapeHtmlGas_(req.id) + ')' +
    '</div>' +
    '</body></html>';
}

function buildBranchRequisitionPdfBlob_(req) {
  const html = buildBranchRequisitionHtml_(req);
  const fileName = 'GELV_Branch_Requisition_' + String(req.id || 'SLIP').replace(/[^A-Za-z0-9_-]/g, '_') + '.pdf';
  return HtmlService.createHtmlOutput(html)
    .getBlob()
    .getAs(MimeType.PDF)
    .setName(fileName);
}

function apiCreateBranchRequest(payload) {
  if (!payload || !payload.branchName || !payload.requesterEmail || !payload.items || !payload.items.length) {
    return { success: false, error: 'Missing branch requisition details or items.' };
  }

  const activeGoogle = (function () { try { return Session.getActiveUser().getEmail() || ''; } catch (_e) { return ''; } })();
  const targetEmails = resolveHqTargetEmails_(payload.requesterEmail, payload.sessionEmail || activeGoogle);
  const targetDisplay = targetEmails.join(', ');

  const list = readSheetObjects_('BranchRequests').map(hydrateBranchRequest_);
  const newReq = {
    id: 'BR-' + String(Date.now()).slice(-6),
    branchName: payload.branchName,
    branchCode: payload.branchCode || 'BR-GEN',
    requesterName: payload.requesterName || payload.requesterEmail,
    requesterEmail: payload.requesterEmail,
    requesterRole: payload.requesterRole || 'Branch Staff',
    requiredByDate: payload.requiredByDate || new Date(Date.now() + 5 * 86400000).toISOString().split('T')[0],
    priority: payload.priority || 'Normal',
    purpose: payload.purpose || 'Branch inventory replenishment',
    items: payload.items,
    status: 'Pending HQ Review',
    shippingStatus: 'Pending Fulfillment',
    courierName: '',
    trackingNumber: '',
    estimatedDeliveryDate: '',
    shippedAt: '',
    deliveredAt: '',
    lastNotifiedAt: '',
    notifications: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    hqNotes: '',
    dispatchedToEmail: targetDisplay,
    sentToEmails: targetEmails.concat([payload.requesterEmail])
  };

  list.unshift(newReq);
  writeSheetObjects_('BranchRequests', list.map(serializeBranchRequest_));

  appendAuditLog_({
    itemId: newReq.id,
    itemTitle: 'Branch Requisition: ' + newReq.branchName,
    updatedBy: newReq.requesterName + ' (' + newReq.branchCode + ')',
    reason: 'Submitted requisition with ' + newReq.items.length + ' line(s) to ' + targetDisplay
  });

  let pdfBlob = null;
  let pdfBase64 = '';
  let pdfFileName = 'GELV_Branch_Requisition_' + newReq.id + '.pdf';
  try {
    pdfBlob = buildBranchRequisitionPdfBlob_(newReq);
    pdfFileName = pdfBlob.getName();
    pdfBase64 = Utilities.base64Encode(pdfBlob.getBytes());
  } catch (pdfErr) {
    Logger.log('PDF generation failed: ' + pdfErr);
  }

  // Dispatch Email with attached PDF to resolved HQ Target Email(s)
  let emailSent = false;
  let emailError = '';
  try {
    const itemLines = newReq.items.map(function (it, idx) {
      return (idx + 1) + '. ' + it.itemTitle + ' (' + it.category + ') — Qty: ' + it.requestedQuantity;
    }).join('\n');
    const mailOptions = {
      to: targetDisplay,
      replyTo: newReq.requesterEmail,
      subject: '[GELV Requisition ' + newReq.id + '] ' + newReq.branchName + ' (' + newReq.priority + ')',
      body: 'New branch supply requisition submitted:\n\n' +
        'Requisition ID: ' + newReq.id + '\n' +
        'Branch: ' + newReq.branchName + ' (' + newReq.branchCode + ')\n' +
        'Requester: ' + newReq.requesterName + ' <' + newReq.requesterEmail + '> (' + newReq.requesterRole + ')\n' +
        'Required By: ' + newReq.requiredByDate + '\n' +
        'Purpose: ' + newReq.purpose + '\n\nItems:\n' + itemLines + '\n\n' +
        (pdfBlob ? 'Attached PDF Slip: ' + pdfFileName : 'PDF attachment unavailable.')
    };
    if (pdfBlob) {
      mailOptions.attachments = [pdfBlob];
    }
    MailApp.sendEmail(mailOptions);
    emailSent = true;
  } catch (mailErr) {
    emailError = String(mailErr && mailErr.message ? mailErr.message : mailErr);
    Logger.log('HQ notification email skipped/failed: ' + emailError);
  }

  return {
    success: true,
    emailSent: emailSent,
    emailError: emailError,
    pdfBase64: pdfBase64,
    pdfFileName: pdfFileName,
    message: emailSent
      ? 'Branch Requisition ' + newReq.id + ' submitted with PDF and emailed to ' + targetDisplay + '!'
      : 'Branch Requisition ' + newReq.id + ' saved and PDF generated, but email dispatch failed: ' + (emailError || 'Check MailApp authorization.'),
    data: newReq
  };
}

function apiDownloadBranchRequestPdf(sessionCtx, requestId) {
  const ctx = resolveSessionContext_(sessionCtx);
  const canViewAll = ctx.isAdmin;
  const list = readSheetObjects_('BranchRequests').map(hydrateBranchRequest_);
  const req = list.find(function (r) { return r.id === requestId; });
  if (!req) {
    return { success: false, error: 'Requisition not found.' };
  }
  if (!canViewAll) {
    const codeMatch = ctx.branchCode && req.branchCode.toLowerCase() === ctx.branchCode.toLowerCase();
    const nameMatch = ctx.branchName && req.branchName.toLowerCase() === ctx.branchName.toLowerCase();
    if (!codeMatch && !nameMatch) {
      return { success: false, error: 'Unauthorized to access this branch requisition PDF.' };
    }
  }
  try {
    const pdfBlob = buildBranchRequisitionPdfBlob_(req);
    return {
      success: true,
      pdfBase64: Utilities.base64Encode(pdfBlob.getBytes()),
      pdfFileName: pdfBlob.getName()
    };
  } catch (err) {
    return { success: false, error: 'Failed to generate PDF: ' + (err && err.message ? err.message : err) };
  }
}

function apiSendBranchRequestEmail(sessionCtx, emailPayload) {
  const ctx = resolveSessionContext_(sessionCtx);
  const reqId = emailPayload && emailPayload.requestId ? String(emailPayload.requestId) : '';
  const list = readSheetObjects_('BranchRequests').map(hydrateBranchRequest_);
  const req = list.find(function (r) { return r.id === reqId; });
  if (!req) {
    return { success: false, error: 'Requisition not found.' };
  }
  if (!ctx.isAdmin) {
    const codeMatch = ctx.branchCode && req.branchCode.toLowerCase() === ctx.branchCode.toLowerCase();
    const nameMatch = ctx.branchName && req.branchName.toLowerCase() === ctx.branchName.toLowerCase();
    const emailMatch = ctx.email && req.requesterEmail && req.requesterEmail.toLowerCase() === ctx.email.toLowerCase();
    if (!codeMatch && !nameMatch && !emailMatch) {
      return { success: false, error: 'Unauthorized to email this branch requisition.' };
    }
  }

  const defaultTargets = resolveHqTargetEmails_(req.requesterEmail, ctx.email).join(', ');
  const rawTo = String((emailPayload && emailPayload.to) || defaultTargets).trim();
  const validToList = rawTo.split(/[,;\s]+/).map(function (s) { return s.trim(); }).filter(function (s) { return s.indexOf('@') !== -1; });
  if (!validToList.length) {
    return { success: false, error: 'At least one valid recipient email address is required.' };
  }
  const toEmail = validToList.join(', ');
  const ccEmail = emailPayload && emailPayload.cc ? String(emailPayload.cc).trim() : '';
  const subject = String((emailPayload && emailPayload.subject) || ('[GELV Requisition ' + req.id + '] ' + req.branchName + ' (' + (req.priority || 'Normal') + ')')).trim();
  const body = String((emailPayload && emailPayload.body) || ('Requisition ' + req.id + ' from ' + req.branchName)).trim();

  try {
    const pdfBlob = buildBranchRequisitionPdfBlob_(req);
    const mailOptions = {
      to: toEmail,
      replyTo: req.requesterEmail || toEmail,
      subject: subject,
      body: body,
      attachments: [pdfBlob]
    };
    if (ccEmail && ccEmail.indexOf('@') !== -1) {
      mailOptions.cc = ccEmail;
    }
    MailApp.sendEmail(mailOptions);
    return {
      success: true,
      to: toEmail,
      pdfFileName: pdfBlob.getName(),
      message: 'Requisition ' + req.id + ' with PDF sent to ' + toEmail + '.'
    };
  } catch (err) {
    return {
      success: false,
      error: 'Gmail/MailApp send failed: ' + (err && err.message ? err.message : err)
    };
  }
}

function apiAdminUpdateBranchRequest(sessionCtx, requestId, updates) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const list = readSheetObjects_('BranchRequests').map(hydrateBranchRequest_);
  const idx = list.findIndex(function (r) { return r.id === requestId; });
  if (idx === -1) return { success: false, error: 'Requisition not found.' };

  const target = list[idx];
  const adminActor = ctx.email || 'HQ Admin (' + HQ_TARGET_EMAIL + ')';

  if (updates.status) target.status = updates.status;
  if (updates.hqNotes !== undefined) target.hqNotes = updates.hqNotes;
  if (updates.shippingStatus) target.shippingStatus = updates.shippingStatus;
  if (updates.courierName !== undefined) target.courierName = updates.courierName;
  if (updates.trackingNumber !== undefined) target.trackingNumber = updates.trackingNumber;
  if (updates.estimatedDeliveryDate !== undefined) target.estimatedDeliveryDate = updates.estimatedDeliveryDate;
  if (updates.shippingStatus === 'Shipped Out & En Route' && !target.shippedAt) {
    target.shippedAt = new Date().toISOString();
  }
  if (updates.shippingStatus === 'Delivered') {
    target.deliveredAt = new Date().toISOString();
  }
  target.updatedAt = new Date().toISOString();

  if (updates.sendNotification !== false) {
    if (!target.notifications) target.notifications = [];
    const notif = {
      id: 'notif-' + Date.now(),
      type: updates.status === 'Declined' ? 'Request Declined' : (updates.shippingStatus ? 'Shipped Out' : 'Approval Notice'),
      title: 'Requisition ' + target.id + ' Updated: ' + target.status,
      message: target.hqNotes || ('Status set to ' + target.status + (target.trackingNumber ? ' | Waybill: ' + target.trackingNumber : '')),
      timestamp: new Date().toISOString(),
      sentBy: adminActor,
      recipientEmail: target.requesterEmail
    };
    target.notifications.unshift(notif);
    target.lastNotifiedAt = notif.timestamp;

    try {
      MailApp.sendEmail({
        to: target.requesterEmail,
        subject: '[GELV HQ Update] Requisition ' + target.id + ' — ' + target.status,
        body: notif.title + '\n\n' + notif.message + '\n\nUpdated by: ' + adminActor
      });
    } catch (e) {}
  }

  list[idx] = target;
  writeSheetObjects_('BranchRequests', list.map(serializeBranchRequest_));
  return { success: true, data: target };
}

// --- Employee Accounts, Temporary Trainee Clearance & Drive JSON ---

function apiAdminGetEmployees(sessionCtx) {
  assertAdminSubStrain_(sessionCtx, false);
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  return { success: true, data: employees };
}

function apiAdminCreateEmployee(sessionCtx, payload) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  if (!payload || !payload.name || !payload.email) {
    return { success: false, error: 'Name and corporate email are required.' };
  }
  const normalized = String(payload.email).toLowerCase().trim();
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  if (employees.some(function (e) { return (e.email || '').toLowerCase() === normalized; })) {
    return { success: false, error: 'An employee with email ' + normalized + ' already exists.' };
  }

  const branchName = payload.branchName || OFFICIAL_BRANCHES[0].name;
  const branchObj = OFFICIAL_BRANCHES.find(function (b) { return b.name === branchName; });
  const tempClearance = payload.temporaryAdminClearance || null;

  const newEmp = {
    id: 'EMP-' + String(Date.now()).slice(-4),
    uid: 'uid-' + Date.now(),
    name: String(payload.name).trim(),
    email: normalized,
    branchName: branchName,
    branchCode: payload.branchCode || (branchObj ? branchObj.code : 'GELV-01'),
    role: payload.role || 'Graphic Artist',
    department: payload.department || 'Operations',
    phone: payload.phone || '',
    status: payload.status || 'Active',
    authProvider: payload.authProvider || 'password',
    tempPassword: payload.tempPassword || 'Tokikaze@1',
    recoveryNote: payload.recoveryNote || 'Provisioned via GAS Admin Portal',
    createdAt: new Date().toISOString(),
    lastLogin: '',
    temporaryAdminClearance: tempClearance
  };
  newEmp.adminDbAccess = hasEmployeeAdminAccess_(newEmp);

  employees.push(newEmp);
  writeSheetObjects_('Employees', employees.map(serializeEmployee_));
  const prov = saveUserProvisioningJson_(newEmp, ctx.email || 'HQ Administrator');

  appendAuditLog_({
    itemId: newEmp.id,
    itemTitle: 'Provisioned Employee: ' + newEmp.name,
    updatedBy: ctx.email || 'HQ Administrator',
    reason: 'Created employee (' + newEmp.role + ') & Drive JSON (' + prov.filename + ')'
  });

  return { success: true, provisionedFile: prov.filename, data: newEmp };
}

function apiAdminUpdateEmployee(sessionCtx, empId, updates) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const idx = employees.findIndex(function (e) { return e.id === empId; });
  if (idx === -1) return { success: false, error: 'Employee not found.' };

  const emp = employees[idx];
  ['name', 'email', 'branchName', 'branchCode', 'role', 'department', 'phone', 'status', 'recoveryNote'].forEach(function (k) {
    if (updates[k] !== undefined) emp[k] = updates[k];
  });
  if (updates.tempPassword) emp.tempPassword = updates.tempPassword;
  emp.adminDbAccess = hasEmployeeAdminAccess_(emp);
  employees[idx] = emp;

  writeSheetObjects_('Employees', employees.map(serializeEmployee_));
  saveUserProvisioningJson_(emp, ctx.email || 'HQ Administrator');

  return { success: true, data: emp };
}

function apiAdminDeleteEmployee(sessionCtx, empId) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const idx = employees.findIndex(function (e) { return e.id === empId; });
  if (idx === -1) return { success: false, error: 'Employee not found.' };

  const deleted = employees.splice(idx, 1)[0];
  writeSheetObjects_('Employees', employees.map(serializeEmployee_));

  appendAuditLog_({
    itemId: deleted.id,
    itemTitle: 'Removed Employee: ' + deleted.name,
    updatedBy: ctx.email || 'HQ Administrator',
    reason: 'Removed employee (' + deleted.email + ')'
  });

  return { success: true, data: deleted };
}

function apiAdminSetEmployeePassword(sessionCtx, empId, newPassword, reason) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  if (!newPassword || String(newPassword).trim().length < 6) {
    return { success: false, error: 'Password must be at least 6 characters.' };
  }
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const idx = employees.findIndex(function (e) { return e.id === empId; });
  if (idx === -1) return { success: false, error: 'Employee not found.' };

  const emp = employees[idx];
  emp.tempPassword = String(newPassword).trim();
  emp.status = 'Active';
  emp.lastPasswordReset = new Date().toISOString();
  employees[idx] = emp;

  writeSheetObjects_('Employees', employees.map(serializeEmployee_));
  saveUserProvisioningJson_(emp, ctx.email || 'HQ Administrator');

  appendAuditLog_({
    itemId: emp.id,
    itemTitle: 'Manual Password Set: ' + emp.name,
    updatedBy: ctx.email || 'HQ Administrator',
    reason: reason || 'Admin manual password update'
  });

  return { success: true, data: emp };
}

function apiAdminGenerateRecoveryToken(sessionCtx, empId, actionType, reason) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const idx = employees.findIndex(function (e) { return e.id === empId; });
  if (idx === -1) return { success: false, error: 'Employee not found.' };

  const emp = employees[idx];
  const token = 'RCV-' + Math.random().toString(36).substring(2, 8).toUpperCase() + '-' + String(Date.now()).slice(-4);
  emp.resetRecoveryToken = token;
  emp.lastPasswordReset = new Date().toISOString();
  if (actionType === 'unlock') emp.status = 'Active';
  employees[idx] = emp;

  writeSheetObjects_('Employees', employees.map(serializeEmployee_));
  saveUserProvisioningJson_(emp, ctx.email || 'HQ Recovery Hub');

  appendAuditLog_({
    itemId: emp.id,
    itemTitle: 'Account Recovery: ' + emp.name,
    updatedBy: ctx.email || 'HQ Recovery Hub',
    reason: (reason || 'Generated recovery token') + ' [' + token + ']'
  });

  return { success: true, recoveryToken: token, data: emp };
}

function apiAdminGrantTempClearance(sessionCtx, empId, payload) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const idx = employees.findIndex(function (e) { return e.id === empId; });
  if (idx === -1) return { success: false, error: 'Employee account not found.' };

  const now = Date.now();
  let expiresMs;
  if (payload && payload.customExpiresAt) {
    expiresMs = new Date(payload.customExpiresAt).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= now) {
      return { success: false, error: 'Custom expiration date/time must be in the future.' };
    }
  } else {
    const hours = Number(payload && payload.durationHours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 720) {
      return { success: false, error: 'Duration hours must be between 0.5 and 720 hours.' };
    }
    expiresMs = now + hours * 3600000;
  }

  const emp = employees[idx];
  const actor = (payload && payload.grantedBy) || ctx.email || 'HQ Administrator';
  emp.temporaryAdminClearance = {
    active: true,
    grantedAt: new Date(now).toISOString(),
    expiresAt: new Date(expiresMs).toISOString(),
    grantedBy: actor,
    reason: (payload && payload.reason) ? String(payload.reason).trim() : 'Trainee Admin Temporary Clearance'
  };
  emp.adminDbAccess = true;
  employees[idx] = emp;

  writeSheetObjects_('Employees', employees.map(serializeEmployee_));
  const prov = saveUserProvisioningJson_(emp, actor + ' (Temp Trainee Clearance)');

  appendAuditLog_({
    itemId: emp.id,
    itemTitle: 'Temporary Admin Clearance Granted: ' + emp.name,
    updatedBy: actor,
    reason: 'Granted temporary trainee admin clearance until ' + new Date(expiresMs).toISOString() + ' [' + prov.filename + ']'
  });

  return {
    success: true,
    message: 'Temporary Trainee Admin Clearance activated for ' + emp.name + ' until ' + new Date(expiresMs).toLocaleString() + '.',
    data: emp
  };
}

function apiAdminRevokeTempClearance(sessionCtx, empId) {
  const ctx = assertAdminSubStrain_(sessionCtx, false);
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const idx = employees.findIndex(function (e) { return e.id === empId; });
  if (idx === -1) return { success: false, error: 'Employee account not found.' };

  const emp = employees[idx];
  const actor = ctx.email || 'HQ Administrator';
  const revokedAt = new Date().toISOString();

  if (emp.temporaryAdminClearance) {
    emp.temporaryAdminClearance = Object.assign({}, emp.temporaryAdminClearance, {
      active: false,
      revokedAt: revokedAt
    });
  }
  emp.adminDbAccess = hasEmployeeAdminAccess_(emp);
  employees[idx] = emp;

  writeSheetObjects_('Employees', employees.map(serializeEmployee_));
  const prov = saveUserProvisioningJson_(emp, actor + ' (Revoked Temp Clearance)');

  appendAuditLog_({
    itemId: emp.id,
    itemTitle: 'Temporary Admin Clearance Revoked: ' + emp.name,
    updatedBy: actor,
    reason: 'Revoked temporary trainee admin clearance for ' + emp.email + ' [' + prov.filename + ']'
  });

  return {
    success: true,
    message: 'Temporary Trainee Admin Clearance revoked for ' + emp.name + '.',
    data: emp
  };
}

function apiListProvisionedJsonFiles(sessionCtx) {
  assertAdminSubStrain_(sessionCtx, false);
  const folder = getOrInitProvisionedFolder_();
  const files = folder.getFiles();
  const list = [];
  while (files.hasNext()) {
    const f = files.next();
    if (!f.getName().endsWith('.json')) continue;
    try {
      const content = JSON.parse(f.getBlob().getDataAsString());
      list.push({
        fileName: f.getName(),
        fileId: f.getId(),
        url: f.getUrl(),
        updatedAt: f.getLastUpdated().toISOString(),
        content: content
      });
    } catch (e) {}
  }
  return { success: true, folderUrl: folder.getUrl(), data: list };
}

function apiGetUserProvisionedJson(empIdOrEmail) {
  const employees = readSheetObjects_('Employees').map(hydrateEmployee_);
  const key = String(empIdOrEmail || '').toLowerCase().trim();
  const emp = employees.find(function (e) {
    return e.id.toLowerCase() === key || (e.email || '').toLowerCase() === key;
  });
  if (!emp) return { success: false, error: 'Employee not found.' };
  const prov = saveUserProvisioningJson_(emp, 'Profile JSON Read');
  return { success: true, fileName: prov.filename, data: prov.payload };
}

// ============================================================================
// INITIAL SEEDS
// ============================================================================

function getInitialEmployees_() {
  const now = new Date().toISOString();
  return [
    {
      id: 'EMP-001',
      uid: 'uid-emp-001',
      name: 'Jade Sumalinog',
      email: 'jade.gelv8@gmail.com',
      branchName: 'GELV INC Advertising',
      branchCode: 'GELV-01',
      role: 'Admin Assistant',
      adminDbAccess: true,
      department: 'HQ Administration',
      phone: '+63 969 036 7593',
      status: 'Active',
      authProvider: 'password',
      tempPassword: 'Tokikaze@1',
      createdAt: '2025-01-10T08:00:00.000Z',
      lastLogin: now,
      recoveryNote: 'HQ Admin account for GELV INC Advertising location.'
    },
    {
      id: 'EMP-002',
      uid: 'uid-emp-002',
      name: 'Jade Executive Admin',
      email: 'JYS@gelvinc.com',
      branchName: 'GELV INC Advertising',
      branchCode: 'GELV-01',
      role: 'CEO',
      department: 'Executive & Supply Chain Logistics',
      phone: '+63 917 889 0101',
      status: 'Active',
      authProvider: 'google',
      tempPassword: 'Tokikaze@1',
      createdAt: '2025-01-10T08:00:00.000Z',
      lastLogin: now,
      recoveryNote: 'Corporate executive email account.'
    },
    {
      id: 'EMP-003',
      uid: 'uid-emp-003',
      name: 'Marco Reyes',
      email: 'gps.branch@gelvinc.com',
      branchName: 'Great Print & Sign',
      branchCode: 'GPS-02',
      role: 'Graphic Artist',
      department: 'Large Format Printing & Substrates',
      phone: '+63 918 223 4455',
      status: 'Active',
      authProvider: 'password',
      createdAt: '2025-02-15T09:30:00.000Z',
      lastLogin: now,
      recoveryNote: 'Lead graphic artist for Sucat Door 0 site.'
    },
    {
      id: 'EMP-004',
      uid: 'uid-emp-004',
      name: 'Victoria Garcia',
      email: 'vgf.branch@gelvinc.com',
      branchName: 'VG Formera',
      branchCode: 'VGF-03',
      role: 'Branch Manager',
      department: 'Acrylic & Panaflex Signage Division',
      phone: '+63 920 554 9912',
      status: 'Active',
      authProvider: 'password',
      createdAt: '2025-03-01T10:15:00.000Z',
      lastLogin: now,
      recoveryNote: 'Branch manager for BF Homes site.'
    },
    {
      id: 'EMP-005',
      uid: 'uid-emp-005',
      name: 'Danilo Cruz',
      email: 'kulay.branch@gelvinc.com',
      branchName: 'Kulay Advertising',
      branchCode: 'KUL-04',
      role: 'Operations Manager',
      department: 'Stickers & High-DPI Color Lab',
      phone: '+63 919 771 8823',
      status: 'Active',
      authProvider: 'password',
      createdAt: '2025-03-20T11:00:00.000Z',
      lastLogin: now,
      recoveryNote: 'Operations manager & vinyl wraps supervisor.'
    },
    {
      id: 'EMP-006',
      uid: 'uid-emp-006',
      name: 'Elena Santos',
      email: 'taytay.branch@gelvinc.com',
      branchName: 'Taytay Print & Sign',
      branchCode: 'TPS-05',
      role: 'Logistics',
      department: 'Regional Dispatch & Sign Fabrication',
      phone: '+63 917 334 1190',
      status: 'Active',
      authProvider: 'password',
      createdAt: '2025-04-05T08:45:00.000Z',
      lastLogin: now,
      recoveryNote: 'Rizal provincial dispatch and stock logistics coordinator.'
    }
  ];
}

function getSeedBranchRequests_() {
  const now = Date.now();
  return [
    {
      id: 'BR-892011',
      branchName: 'Great Print & Sign',
      branchCode: 'GPS-02',
      requesterName: 'Marco Reyes',
      requesterEmail: 'gps.branch@gelvinc.com',
      requesterRole: 'Graphic Artist',
      requiredByDate: new Date(now + 3 * 86400000).toISOString().split('T')[0],
      priority: 'High Priority',
      purpose: 'Restock heavy gloss tarpaulin rolls for city billboard campaigns',
      items: [{
        itemId: 'item-1',
        itemTitle: 'Heavy-Duty Frontlit Gloss Tarpaulin 13oz',
        category: 'Tarpaulin',
        dimensions: '10ft x 164ft (3.2m x 50m)',
        requestedQuantity: 8,
        unit: 'rolls'
      }],
      status: 'Approved & Dispatched',
      shippingStatus: 'Shipped Out & En Route',
      courierName: 'GELV Logistics Fleet - Truck #4',
      trackingNumber: 'TRK-GPS-49201',
      estimatedDeliveryDate: new Date(now + 2 * 86400000).toISOString().split('T')[0],
      shippedAt: new Date(now - 3600000 * 6).toISOString(),
      createdAt: new Date(now - 86400000 * 2).toISOString(),
      updatedAt: new Date(now - 3600000 * 6).toISOString(),
      dispatchedToEmail: HQ_TARGET_EMAIL,
      sentToEmails: [HQ_TARGET_EMAIL, 'gps.branch@gelvinc.com'],
      notifications: [{
        id: 'notif-1',
        type: 'Waybill & Shipment Dispatched',
        title: 'Materials Shipped to Great Print & Sign',
        message: 'Your requisition of 8 rolls has been dispatched via Logistics Truck #4. Waybill: TRK-GPS-49201.',
        recipientEmail: 'gps.branch@gelvinc.com',
        sentBy: 'HQ Admin (' + HQ_TARGET_EMAIL + ')',
        timestamp: new Date(now - 3600000 * 6).toISOString()
      }]
    },
    {
      id: 'BR-741029',
      branchName: 'VG Formera',
      branchCode: 'VGF-03',
      requesterName: 'Victoria Garcia',
      requesterEmail: 'vgf.branch@gelvinc.com',
      requesterRole: 'Branch Manager',
      requiredByDate: new Date(now + 5 * 86400000).toISOString().split('T')[0],
      priority: 'Normal',
      purpose: 'Panaflex flex banners and lightbox backdrops for commercial clients',
      items: [{
        itemId: 'item-3',
        itemTitle: 'Commercial Panaflex Backlit Substrate Flex Banner',
        category: 'Panaflex',
        dimensions: '8.2ft x 164ft (2.5m x 50m)',
        requestedQuantity: 5,
        unit: 'rolls'
      }],
      status: 'Pending HQ Review',
      shippingStatus: 'Pending Fulfillment',
      createdAt: new Date(now - 86400000).toISOString(),
      updatedAt: new Date(now - 86400000).toISOString(),
      dispatchedToEmail: HQ_TARGET_EMAIL,
      sentToEmails: [HQ_TARGET_EMAIL, 'vgf.branch@gelvinc.com'],
      notifications: []
    },
    {
      id: 'BR-618302',
      branchName: 'Kulay Advertising',
      branchCode: 'KUL-04',
      requesterName: 'Danilo Cruz',
      requesterEmail: 'kulay.branch@gelvinc.com',
      requesterRole: 'Operations Manager',
      requiredByDate: new Date(now + 4 * 86400000).toISOString().split('T')[0],
      priority: 'Emergency Restock',
      purpose: 'Vehicle wrap vinyl sticker rolls for fleet branding project',
      items: [{
        itemId: 'item-5',
        itemTitle: 'Self-Adhesive Premium Gloss Vinyl Sticker Roll',
        category: 'Stickers',
        dimensions: '4.5ft x 164ft (1.37m x 50m)',
        requestedQuantity: 6,
        unit: 'rolls'
      }],
      status: 'Pending HQ Review',
      shippingStatus: 'Pending Fulfillment',
      createdAt: new Date(now - 3600000 * 12).toISOString(),
      updatedAt: new Date(now - 3600000 * 12).toISOString(),
      dispatchedToEmail: HQ_TARGET_EMAIL,
      sentToEmails: [HQ_TARGET_EMAIL, 'kulay.branch@gelvinc.com'],
      notifications: []
    },
    {
      id: 'BR-552914',
      branchName: 'Taytay Print & Sign',
      branchCode: 'TPS-05',
      requesterName: 'Elena Santos',
      requesterEmail: 'taytay.branch@gelvinc.com',
      requesterRole: 'Logistics',
      requiredByDate: new Date(now + 6 * 86400000).toISOString().split('T')[0],
      priority: 'Normal',
      purpose: 'Large format satin photographic paper replenishment',
      items: [{
        itemId: 'item-8',
        itemTitle: 'Large Format Microporous Satin Photo Paper Roll',
        category: 'Photopapers',
        dimensions: '3ft x 100ft (0.914m x 30m)',
        requestedQuantity: 4,
        unit: 'rolls'
      }],
      status: 'Approved & Dispatched',
      shippingStatus: 'Delivered',
      courierName: 'Direct Branch Dispatch',
      trackingNumber: 'TRK-TPS-91023',
      estimatedDeliveryDate: new Date(now - 86400000).toISOString().split('T')[0],
      shippedAt: new Date(now - 86400000 * 2).toISOString(),
      createdAt: new Date(now - 86400000 * 3).toISOString(),
      updatedAt: new Date(now - 86400000).toISOString(),
      dispatchedToEmail: HQ_TARGET_EMAIL,
      sentToEmails: [HQ_TARGET_EMAIL, 'taytay.branch@gelvinc.com'],
      notifications: []
    }
  ];
}
