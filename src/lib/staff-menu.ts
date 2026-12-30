/**
 * Role-aware staff menu configuration [v6.8D — Platform Security Hardening]
 *
 * Menu hiding is UX only — server-side RBAC remains mandatory on every route.
 * Role filtering (menuForRole) is unchanged by the icon/group presentation
 * layer: every item carries a semantic icon name (src/lib/staff-icons.ts)
 * and a group id for the grouped sidebar.
 *
 * Role markers:
 *   'super-admin-only' → only super_admin
 *   'owner-tier'       → super_admin + owner (business-level full access)
 *   literal role name  → that specific role
 */
import type { StaffRole } from './rbac';
import { isSuperAdmin, isOwnerTier } from './rbac';
import type { StaffIconName } from './staff-icons';

export type MenuGroupId = 'overview' | 'sell' | 'catalog' | 'fulfil' | 'support' | 'manage';

export const MENU_GROUPS: { id: MenuGroupId; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'sell', label: 'Sell' },
  { id: 'catalog', label: 'Catalog' },
  { id: 'fulfil', label: 'Fulfil' },
  { id: 'support', label: 'Support' },
  { id: 'manage', label: 'Manage' },
];

/** Live-count slots rendered as sidebar badges when > 0 (counts supplied by StaffLayout). */
export type MenuBadgeKey = 'pendingReview' | 'packingQueue' | 'lowStock' | 'fraudFlagged';

export interface MenuItem {
  label: string;
  href: string;
  icon: StaffIconName;
  group: MenuGroupId;
  badge?: MenuBadgeKey;
  roles: Array<StaffRole | 'owner-tier' | 'super-admin-only'>;
}

const ALL: MenuItem[] = [
  { label: 'Dashboard', href: '/staff', icon: 'dashboard', group: 'overview', roles: ['owner-tier', 'manager', 'staff', 'viewer'] },
  { label: 'Reports', href: '/staff/reports', icon: 'reports', group: 'overview', roles: ['owner-tier', 'manager', 'viewer'] },

  { label: 'Orders', href: '/staff/orders', icon: 'orders', group: 'sell', badge: 'pendingReview', roles: ['owner-tier', 'manager', 'staff'] },
  { label: 'Create Order', href: '/staff/sales/new', icon: 'createOrder', group: 'sell', roles: ['owner-tier', 'manager', 'staff'] },
  { label: 'In-Store Order', href: '/staff/sales/instore', icon: 'inStore', group: 'sell', roles: ['owner-tier', 'manager', 'staff'] },
  { label: 'POS Invoice', href: '/staff/sales/pos', icon: 'pos', group: 'sell', roles: ['owner-tier', 'manager', 'staff'] },
  { label: 'POS History', href: '/staff/sales/pos-history', icon: 'posHistory', group: 'sell', roles: ['owner-tier', 'manager', 'staff'] },
  { label: 'My Orders', href: '/staff/sales/orders', icon: 'myOrders', group: 'sell', roles: ['staff'] },
  { label: 'Product Search', href: '/staff/sales/search', icon: 'productSearch', group: 'sell', roles: ['staff'] },
  { label: 'Customer Notes', href: '/staff/sales/notes', icon: 'customerNotes', group: 'sell', roles: ['staff'] },
  { label: 'Sales Dashboard', href: '/staff/sales', icon: 'salesDashboard', group: 'sell', roles: ['staff'] },

  { label: 'Products', href: '/staff/products', icon: 'products', group: 'catalog', roles: ['owner-tier', 'manager'] },
  { label: 'New Product', href: '/staff/products/new', icon: 'newProduct', group: 'catalog', roles: ['owner-tier', 'manager'] },
  { label: 'Inventory', href: '/staff/inventory', icon: 'inventory', group: 'catalog', badge: 'lowStock', roles: ['owner-tier', 'manager'] },
  { label: 'Media Upload', href: '/staff/media', icon: 'mediaUpload', group: 'catalog', roles: ['owner-tier', 'manager'] },
  { label: 'Reviews', href: '/staff/reviews', icon: 'reviews', group: 'catalog', roles: ['owner-tier', 'manager'] },

  { label: 'Packing Queue', href: '/staff/packing', icon: 'packing', group: 'fulfil', badge: 'packingQueue', roles: ['staff'] },
  { label: 'Packed Orders', href: '/staff/packing/packed', icon: 'packed', group: 'fulfil', roles: ['staff'] },
  { label: 'Courier Handoff', href: '/staff/packing/courier', icon: 'courier', group: 'fulfil', roles: ['staff'] },
  { label: 'Print Slips', href: '/staff/packing/slips', icon: 'printSlips', group: 'fulfil', roles: ['staff'] },

  { label: 'Support', href: '/staff/support', icon: 'support', group: 'support', roles: ['owner-tier', 'manager', 'staff'] },
  { label: 'Order Search', href: '/staff/support/search', icon: 'orderSearch', group: 'support', roles: ['staff'] },
  { label: 'Escalations', href: '/staff/support/escalations', icon: 'escalations', group: 'support', roles: ['staff'] },
  { label: 'Fraud Review', href: '/staff/fraud', icon: 'fraud', group: 'support', badge: 'fraudFlagged', roles: ['owner-tier', 'manager'] },

  { label: 'Coupon Management', href: '/staff/coupons', icon: 'coupons', group: 'manage', roles: ['owner-tier'] },
  { label: 'Staff Users', href: '/staff/users', icon: 'staffUsers', group: 'manage', roles: ['owner-tier'] },
  { label: 'Roles & Permissions', href: '/staff/roles', icon: 'roles', group: 'manage', roles: ['super-admin-only'] },
  { label: 'Site Settings', href: '/staff/settings', icon: 'settings', group: 'manage', roles: ['owner-tier'] },
  { label: 'Security (2FA)', href: '/staff/settings/totp', icon: 'security', group: 'manage', roles: ['owner-tier'] },
  { label: 'Media / R2', href: '/staff/media-admin', icon: 'mediaR2', group: 'manage', roles: ['owner-tier'] },
  { label: 'Audit Logs', href: '/staff/audit', icon: 'audit', group: 'manage', roles: ['owner-tier', 'viewer'] },
  { label: 'Guardrails', href: '/staff/guardrails', icon: 'guardrails', group: 'manage', roles: ['owner-tier', 'viewer'] },
  { label: 'API Code / Developer', href: '/staff/api-code', icon: 'apiCode', group: 'manage', roles: ['super-admin-only', 'viewer'] },
  { label: 'Backups', href: '/staff/backups', icon: 'backups', group: 'manage', roles: ['super-admin-only'] },
];

export function menuForRole(role: StaffRole): MenuItem[] {
  const superAdmin = isSuperAdmin(role);
  const owner = isOwnerTier(role);
  return ALL.filter(item =>
    item.roles.some(r => {
      if (r === 'super-admin-only') return superAdmin;
      if (r === 'owner-tier') return owner;
      return r === role;
    })
  );
}

export interface MenuGroup {
  id: MenuGroupId;
  label: string;
  items: MenuItem[];
}

/** Role-filtered menu bucketed into presentation groups (empty groups omitted). */
export function groupedMenuForRole(role: StaffRole): MenuGroup[] {
  const items = menuForRole(role);
  return MENU_GROUPS
    .map((group) => ({
      id: group.id,
      label: group.label,
      items: items.filter((item) => item.group === group.id),
    }))
    .filter((group) => group.items.length > 0);
}
