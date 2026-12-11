import type { LanguageCode } from './types';

export interface Translations {
  brandName: string;
  navStore: string;
  navTrack: string;
  navPos: string;
  navBackoffice: string;
  navCourier: string;
  navCart: string;
  heroTitle: string;
  heroSubtitle: string;
  heroCta: string;
  searchPlaceholder: string;
  addToCart: string;
  outOfStock: string;
  checkoutTitle: string;
  codLabel: string;
  placeOrder: string;
  trackOrderTitle: string;
  posPayNow: string;
  posOpenSession: string;
  posCloseSession: string;
  immutableNotice: string;
  integrationsTitle: string;
}

const FR: Translations = {
  brandName: 'Maison Selsebil',
  navStore: 'Boutique',
  navTrack: 'Suivi',
  navPos: 'Caisse POS',
  navBackoffice: 'Gestion',
  navCourier: 'Livreur',
  navCart: 'Panier',
  heroTitle: 'Robinetterie de laiton, raccords de cuivre et chaleur de l’atelier',
  heroSubtitle:
    'Matériel de plomberie fiable pour artisans et particuliers. Commandez en ligne avec paiement espèces à la livraison ou retirez au comptoir.',
  heroCta: 'Parcourir le catalogue',
  searchPlaceholder: 'Rechercher produit, SKU ou code-barres…',
  addToCart: 'Ajouter au panier',
  outOfStock: 'Rupture locale',
  checkoutTitle: 'Finaliser la commande',
  codLabel: 'Paiement en espèces à la livraison (COD)',
  placeOrder: 'Confirmer la commande',
  trackOrderTitle: 'Suivi de commande',
  posPayNow: 'Encaisser',
  posOpenSession: 'Ouvrir la caisse',
  posCloseSession: 'Clôturer la caisse',
  immutableNotice: 'Vente finalisée et immuable — aucune modification ou suppression possible.',
  integrationsTitle: 'Intégrations Cloud — Firebase Auth & Supabase',
};

const AR: Translations = {
  brandName: 'دار سلسبيل',
  navStore: 'المتجر',
  navTrack: 'تتبع الطلب',
  navPos: 'نقطة البيع',
  navBackoffice: 'الإدارة',
  navCourier: 'الموزع',
  navCart: 'السلة',
  heroTitle: 'حنفيات نحاسية وتوصيلات دقيقة بجودة الورشة',
  heroSubtitle:
    'معدات السباكة الموثوقة للحرفيين والأفراد. اطلب عبر الإنترنت مع الدفع نقداً عند الاستلام أو الاستلام من المتجر.',
  heroCta: 'تصفح المنتجات',
  searchPlaceholder: 'ابحث عن منتج أو رمز SKU أو باركود…',
  addToCart: 'أضف إلى السلة',
  outOfStock: 'غير متوفر محلياً',
  checkoutTitle: 'إتمام الطلب',
  codLabel: 'الدفع نقداً عند الاستلام',
  placeOrder: 'تأكيد الطلب',
  trackOrderTitle: 'تتبع حالة الطلب',
  posPayNow: 'تحصيل',
  posOpenSession: 'فتح الصندوق',
  posCloseSession: 'إغلاق الصندوق',
  immutableNotice: 'عملية بيع نهائية غير قابلة للتعديل أو الحذف.',
  integrationsTitle: 'ربط السحابة — Firebase Auth و Supabase',
};

const EN: Translations = {
  brandName: 'Maison Selsebil',
  navStore: 'Storefront',
  navTrack: 'Track Order',
  navPos: 'POS Register',
  navBackoffice: 'Back-Office',
  navCourier: 'Courier',
  navCart: 'Bag',
  heroTitle: 'Brushed brass fixtures, copper fittings, and honest workshop craft',
  heroSubtitle:
    'Dependable plumbing hardware for tradespeople and homeowners. Order online with Cash on Delivery or click-and-collect at the counter.',
  heroCta: 'Browse Catalog',
  searchPlaceholder: 'Search faucet, fitting, SKU, or barcode…',
  addToCart: 'Add to Bag',
  outOfStock: 'Out of stock',
  checkoutTitle: 'Complete Order',
  codLabel: 'Cash on Delivery (COD)',
  placeOrder: 'Confirm Order',
  trackOrderTitle: 'Order Tracking',
  posPayNow: 'Charge',
  posOpenSession: 'Open Register',
  posCloseSession: 'Close Register',
  immutableNotice: 'Finalized sale is strictly immutable — no edits or deletions allowed.',
  integrationsTitle: 'Cloud Integrations — Firebase Auth & Supabase',
};

export function getTranslations(lang: LanguageCode): Translations {
  if (lang === 'ar') return AR;
  if (lang === 'en') return EN;
  return FR;
}
