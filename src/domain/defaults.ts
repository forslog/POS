import type { OrganizationQuotas, ShopBrandConfig } from './types';

export const DEFAULT_ORGANIZATION_QUOTAS: OrganizationQuotas = {
  maxStores: 0,
  maxRegisters: 0,
  maxMembers: 0,
  maxProducts: 0,
  maxOfflineDevices: 0,
  maxMonthlyOrders: 0,
};

export const DEFAULT_SHOP_CONFIG: ShopBrandConfig = {
  shopName: '',
  tagline: '',
  headerTitle: '',
  headerSubtitle: '',
  logoUrl: '',
  wilaya: '',
  commune: '',
  address: '',
  phone: '',
  email: '',
  nif: '',
  rc: '',
  receiptHeaderNote: '',
  receiptFooterNote: '',
  showLogoOnReceipt: false,
  updatedAt: '',
};
