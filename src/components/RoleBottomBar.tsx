import { useEffect, useState } from 'react';
import {
  BarChart3,
  Boxes,
  CheckCircle2,
  ClipboardList,
  LayoutDashboard,
  Info,
  Lock,
  MoreHorizontal,
  Menu,
  PackageSearch,
  Percent,
  ReceiptText,
  ScanBarcode,
  Shield,
  ShoppingBag,
  Store,
  Truck,
  Wallet,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { ActorRole, AppSpace } from '../domain/types';
import type { BackofficeTab } from './BackofficeView';
import type { CourierFilterTab } from './CourierView';

export type PosBottomAction = 'grid' | 'scan' | 'tickets' | 'close_session';

interface BottomBarItem {
  id: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  badge?: number;
  danger?: boolean;
  onSelect: () => void;
}

interface RoleBottomBarProps {
  roleKey: ActorRole;
  space: AppSpace;
  cartCount: number;
  posMode: 'grid' | 'tickets';
  posTicketCount: number;
  hasOpenSession: boolean;
  courierTab: CourierFilterTab;
  courierCounts: {
    active: number;
    delivered: number;
    failed: number;
  };
  backofficeTab: BackofficeTab;
  pendingOutboxCount: number;
  demoImportEnabled?: boolean;
  onSelectSpace: (space: AppSpace) => void;
  onOpenCart: () => void;
  onPosAction: (action: PosBottomAction) => void;
  onSelectCourierTab: (tab: CourierFilterTab) => void;
  onSelectBackofficeTab: (tab: BackofficeTab) => void;
}

export function RoleBottomBar({
  roleKey,
  space,
  cartCount,
  posMode,
  posTicketCount,
  hasOpenSession,
  courierTab,
  courierCounts,
  backofficeTab,
  pendingOutboxCount,
  demoImportEnabled = false,
  onSelectSpace,
  onOpenCart,
  onPosAction,
  onSelectCourierTab,
  onSelectBackofficeTab,
}: RoleBottomBarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopDrawerOpen, setDesktopDrawerOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);

  // Close drawer whenever role or space switches
  useEffect(() => {
    setDrawerOpen(false);
    setDesktopDrawerOpen(false);
  }, [roleKey, space]);

  const primaryItems: BottomBarItem[] = [];
  const overflowItems: BottomBarItem[] = [];

  if (roleKey === 'guest' || roleKey === 'customer') {
    primaryItems.push(
      {
        id: 'storefront',
        label: 'Boutique',
        icon: Store,
        active: space === 'storefront',
        onSelect: () => onSelectSpace('storefront'),
      },
      {
        id: 'client',
        label: roleKey === 'guest' ? 'Suivi jeton' : 'Commandes',
        icon: Truck,
        active: space === 'client',
        onSelect: () => onSelectSpace('client'),
      },
      {
        id: 'cart',
        label: 'Panier',
        icon: ShoppingBag,
        active: false,
        badge: cartCount > 0 ? cartCount : undefined,
        onSelect: onOpenCart,
      },
    );
  } else if (roleKey === 'cashier') {
    primaryItems.push(
      {
        id: 'pos-grid',
        label: 'Caisse',
        icon: Store,
        active: space === 'pos' && posMode === 'grid',
        onSelect: () => onPosAction('grid'),
      },
      {
        id: 'pos-scan',
        label: 'Scanner',
        icon: ScanBarcode,
        active: false,
        onSelect: () => onPosAction('scan'),
      },
      {
        id: 'pos-tickets',
        label: 'Tickets',
        icon: ReceiptText,
        active: space === 'pos' && posMode === 'tickets',
        badge: posTicketCount > 0 ? posTicketCount : undefined,
        onSelect: () => onPosAction('tickets'),
      },
      {
        id: 'pos-close',
        label: hasOpenSession ? 'Clôture Z' : 'Ouvrir caisse',
        icon: Lock,
        active: false,
        danger: hasOpenSession,
        onSelect: () => onPosAction('close_session'),
      },
    );
  } else if (roleKey === 'courier') {
    primaryItems.push(
      {
        id: 'courier-active',
        label: 'Tournée',
        icon: Truck,
        active: courierTab === 'active',
        badge: courierCounts.active > 0 ? courierCounts.active : undefined,
        onSelect: () => onSelectCourierTab('active'),
      },
      {
        id: 'courier-delivered',
        label: 'Livrées',
        icon: CheckCircle2,
        active: courierTab === 'delivered',
        badge: courierCounts.delivered > 0 ? courierCounts.delivered : undefined,
        onSelect: () => onSelectCourierTab('delivered'),
      },
      {
        id: 'courier-failed',
        label: 'Échecs',
        icon: XCircle,
        active: courierTab === 'failed',
        badge: courierCounts.failed > 0 ? courierCounts.failed : undefined,
        onSelect: () => onSelectCourierTab('failed'),
      },
      {
        id: 'courier-summary',
        label: 'Récap COD',
        icon: Wallet,
        active: courierTab === 'summary',
        onSelect: () => onSelectCourierTab('summary'),
      },
    );
  } else if (roleKey === 'manager') {
    primaryItems.push(
      {
        id: 'bo-dashboard',
        label: 'Tableau',
        icon: LayoutDashboard,
        active: space === 'backoffice' && backofficeTab === 'dashboard',
        onSelect: () => onSelectBackofficeTab('dashboard'),
      },
      {
        id: 'bo-catalog',
        label: 'Catalogue & Stock',
        icon: Boxes,
        active: space === 'backoffice' && backofficeTab === 'catalog',
        onSelect: () => onSelectBackofficeTab('catalog'),
      },
      {
        id: 'bo-inventory',
        label: 'Inventaire',
        icon: ClipboardList,
        active: space === 'backoffice' && backofficeTab === 'inventory',
        onSelect: () => onSelectBackofficeTab('inventory'),
      },
      {
        id: 'bo-reports',
        label: 'Rapports',
        icon: BarChart3,
        active: space === 'backoffice' && backofficeTab === 'reports',
        onSelect: () => onSelectBackofficeTab('reports'),
      },
      {
        id: 'space-pos',
        label: 'Caisse POS',
        icon: ReceiptText,
        active: space === 'pos',
        onSelect: () => onSelectSpace('pos'),
      },
    );
  } else if (roleKey === 'admin') {
    primaryItems.push(
      {
        id: 'bo-dashboard',
        label: 'Tableau',
        icon: LayoutDashboard,
        active: space === 'backoffice' && backofficeTab === 'dashboard',
        onSelect: () => onSelectBackofficeTab('dashboard'),
      },
      {
        id: 'bo-catalog',
        label: 'Catalogue & Stock',
        icon: Boxes,
        active: space === 'backoffice' && backofficeTab === 'catalog',
        onSelect: () => onSelectBackofficeTab('catalog'),
      },
      {
        id: 'bo-inventory',
        label: 'Inventaire',
        icon: ClipboardList,
        active: space === 'backoffice' && backofficeTab === 'inventory',
        onSelect: () => onSelectBackofficeTab('inventory'),
      },
      {
        id: 'bo-tax',
        label: 'TVA',
        icon: Percent,
        active: space === 'backoffice' && backofficeTab === 'tax',
        onSelect: () => onSelectBackofficeTab('tax'),
      },
      {
        id: 'bo-reports',
        label: 'Rapports',
        icon: BarChart3,
        active: space === 'backoffice' && backofficeTab === 'reports',
        onSelect: () => onSelectBackofficeTab('reports'),
      },
    );
  } else {
    // Owner: only transactionally persisted workspace modules are exposed.
    primaryItems.push(
      {
        id: 'bo-dashboard',
        label: 'Tableau',
        icon: LayoutDashboard,
        active: space === 'backoffice' && backofficeTab === 'dashboard',
        onSelect: () => onSelectBackofficeTab('dashboard'),
      },
      {
        id: 'bo-catalog',
        label: 'Catalogue & Stock',
        icon: Boxes,
        active: space === 'backoffice' && backofficeTab === 'catalog',
        onSelect: () => onSelectBackofficeTab('catalog'),
      },
      {
        id: 'bo-inventory',
        label: 'Inventaire',
        icon: ClipboardList,
        active: space === 'backoffice' && backofficeTab === 'inventory',
        onSelect: () => onSelectBackofficeTab('inventory'),
      },
      {
        id: 'bo-tax',
        label: 'TVA',
        icon: Percent,
        active: space === 'backoffice' && backofficeTab === 'tax',
        onSelect: () => onSelectBackofficeTab('tax'),
      },
      {
        id: 'bo-reports',
        label: 'Rapports',
        icon: BarChart3,
        active: space === 'backoffice' && backofficeTab === 'reports',
        onSelect: () => onSelectBackofficeTab('reports'),
      },
      {
        id: 'space-pos',
        label: 'Caisse POS',
        icon: ReceiptText,
        active: space === 'pos',
        onSelect: () => onSelectSpace('pos'),
      },
    );
  }

  if (roleKey === 'manager') {
    overflowItems.push({
      id: 'bo-orders',
      label: 'Commandes Web',
      icon: Truck,
      active: space === 'backoffice' && backofficeTab === 'orders',
      onSelect: () => onSelectBackofficeTab('orders'),
    });
  } else if (roleKey === 'admin') {
    overflowItems.push(
      {
        id: 'bo-orders',
        label: 'Commandes Web',
        icon: Truck,
        active: space === 'backoffice' && backofficeTab === 'orders',
        onSelect: () => onSelectBackofficeTab('orders'),
      },
      {
        id: 'bo-team',
        label: 'Équipe & Demandes',
        icon: Shield,
        active: space === 'backoffice' && backofficeTab === 'team',
        onSelect: () => onSelectBackofficeTab('team'),
      },
      {
        id: 'bo-store-config',
        label: 'Boutique publique',
        icon: Store,
        active: space === 'backoffice' && backofficeTab === 'store_config',
        onSelect: () => onSelectBackofficeTab('store_config'),
      },
      {
        id: 'space-pos',
        label: 'Caisse POS',
        icon: ReceiptText,
        active: space === 'pos',
        onSelect: () => onSelectSpace('pos'),
      },
    );
    if (demoImportEnabled) {
      overflowItems.push({
        id: 'bo-demo-import',
        label: 'Import produits démo',
        icon: PackageSearch,
        active: space === 'backoffice' && backofficeTab === 'demo_import',
        onSelect: () => onSelectBackofficeTab('demo_import'),
      });
    }
  } else if (roleKey === 'owner') {
    overflowItems.push(
      {
        id: 'bo-orders',
        label: 'Commandes Web',
        icon: Truck,
        active: space === 'backoffice' && backofficeTab === 'orders',
        onSelect: () => onSelectBackofficeTab('orders'),
      },
      {
        id: 'bo-team',
        label: 'Équipe & Demandes',
        icon: Shield,
        active: space === 'backoffice' && backofficeTab === 'team',
        onSelect: () => onSelectBackofficeTab('team'),
      },
      {
        id: 'bo-store-config',
        label: 'Boutique publique',
        icon: Store,
        active: space === 'backoffice' && backofficeTab === 'store_config',
        onSelect: () => onSelectBackofficeTab('store_config'),
      },
    );
    if (demoImportEnabled) {
      overflowItems.push({
        id: 'bo-demo-import',
        label: 'Import produits démo',
        icon: PackageSearch,
        active: space === 'backoffice' && backofficeTab === 'demo_import',
        onSelect: () => onSelectBackofficeTab('demo_import'),
      });
    }
  }

  overflowItems.push({
    id: 'about',
    label: 'À propos',
    icon: Info,
    active: false,
    onSelect: () => setAboutOpen(true),
  });

  const hasOverflowActive = overflowItems.some((item) => item.active);

  return (
    <>
      {aboutOpen && (
        <div className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="pos-about-title" onClick={() => setAboutOpen(false)}>
          <section className="w-full max-w-md rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#161C19] p-6 shadow-2xl space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 id="pos-about-title" className="text-lg font-semibold">À propos du POS</h2>
              <button type="button" aria-label="Fermer" onClick={() => setAboutOpen(false)} className="rounded-lg p-1.5 hover:bg-[#EFECE4] dark:hover:bg-[#1F2722]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-1">
              <p className="text-base font-semibold">Ramzi · FORSLOG LTD</p>
              <p className="text-sm text-[#5F6C64] dark:text-[#B8C6BD]">Conception et édition de la plateforme POS.</p>
            </div>
            <div className="border-t border-[#E2DDD0] dark:border-[#26302B] pt-3 text-xs text-[#5F6C64] dark:text-[#94A199]">
              Gestion commerciale, caisse, catalogue et inventaire.
            </div>
            <button type="button" onClick={() => setAboutOpen(false)} className="w-full rounded-xl bg-[#2F684E] px-4 py-2.5 text-sm font-semibold text-white">Fermer</button>
          </section>
        </div>
      )}
      <button
        type="button"
        aria-label="Ouvrir le menu principal"
        onClick={() => setDesktopDrawerOpen(true)}
        className="no-print hidden md:flex fixed left-4 top-24 z-40 items-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2.5 text-xs font-semibold shadow-lg hover:border-[#2F684E]"
      >
        <Menu className="h-4 w-4" />
        Menu
      </button>

      {desktopDrawerOpen && (
        <div
          className="no-print fixed inset-0 z-50 hidden bg-black/40 md:flex"
          onClick={() => setDesktopDrawerOpen(false)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation principale"
            onClick={(e) => e.stopPropagation()}
            className="m-auto flex h-[min(680px,90vh)] w-[min(920px,94vw)] overflow-hidden rounded-[28px] border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#161C19] shadow-2xl"
          >
            <nav aria-label={`Navigation rapide ${roleKey}`} className="flex w-[76px] shrink-0 flex-col items-center gap-3 bg-[#20202E] px-2 py-5 text-white">
              <div className="mb-3 grid h-10 w-10 place-items-center rounded-2xl bg-white/10 text-sm font-black uppercase">{roleKey.slice(0,1)}</div>
              {[...primaryItems].slice(0,7).map((item) => {
                const Icon = item.icon;
                return (
                  <button key={item.id} type="button" title={item.label} aria-label={item.label} onClick={() => { item.onSelect(); setDesktopDrawerOpen(false); }}
                    className={`grid h-11 w-11 place-items-center rounded-2xl transition-colors ${item.active ? 'bg-[#2F684E] text-white' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}>
                    <Icon className="h-5 w-5" />
                  </button>
                );
              })}
              <div className="mt-auto">
                <button type="button" aria-label="Fermer le menu" onClick={() => setDesktopDrawerOpen(false)} className="grid h-10 w-10 place-items-center rounded-xl text-white/70 hover:bg-white/10"><X className="h-4 w-4" /></button>
              </div>
            </nav>
            <section className="min-w-0 flex-1 overflow-y-auto p-6 sm:p-8">
              <div className="mb-6 flex items-center justify-between">
                <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#2F684E]">Espace de travail</p><h2 className="mt-1 text-xl font-bold">Navigation · {roleKey}</h2><p className="mt-1 text-xs text-[#78827B]">Accès adaptés aux autorisations de votre rôle</p></div>
                <button type="button" aria-label="Fermer le menu" onClick={() => setDesktopDrawerOpen(false)} className="rounded-xl border border-[#D7D1C3] p-2 hover:bg-[#EFECE4]"><X className="h-4 w-4" /></button>
              </div>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
                {[...primaryItems, ...overflowItems].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button key={item.id} type="button" onClick={() => { item.onSelect(); setDesktopDrawerOpen(false); }}
                      className={`group flex min-h-[126px] flex-col items-start justify-between rounded-2xl border p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${item.active ? 'border-[#2F684E] bg-[#2F684E]/10' : 'border-[#E3E0D8] bg-white dark:border-[#2C3731] dark:bg-[#1B221E]'}`}>
                      <span className={`grid h-11 w-11 place-items-center rounded-2xl ${item.active ? 'bg-[#2F684E] text-white' : 'bg-[#F0F1F5] text-[#24243A] dark:bg-white/10 dark:text-white'}`}><Icon className="h-5 w-5" /></span>
                      <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold"><span className="truncate">{item.label}</span>{item.badge !== undefined && <span className="rounded-full bg-[#2F684E]/15 px-2 py-0.5 text-[10px]">{item.badge}</span>}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          </aside>
        </div>
      )}

      {drawerOpen && overflowItems.length > 0 && (
        <div
          className="no-print fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-3 sm:p-4"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Autres fonctionnalités du rôle"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg mb-16 lg:mb-20 rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#161C19] p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[#E2DDD0] dark:border-[#26302B] pb-2.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#5F6C64] dark:text-[#94A199]">
                Autres fonctionnalités · {roleKey}
              </span>
              <button
                type="button"
                aria-label="Fermer le menu"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-1 text-[#5F6C64] hover:bg-[#EFECE4] dark:hover:bg-[#1F2722]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {overflowItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      item.onSelect();
                      setDrawerOpen(false);
                    }}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-colors ${
                      item.active
                        ? 'border-[#2F684E] bg-[#2F684E] text-white'
                        : 'border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] text-[#1D2420] dark:text-[#EEF1EE] hover:border-[#2F684E]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate flex-1">{item.label}</span>
                    {item.badge !== undefined && (
                      <span className="rounded-md bg-[#1D2420]/10 dark:bg-white/15 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <nav
        aria-label="Barre de navigation par rôle"
        className="no-print fixed bottom-0 inset-x-0 z-40 border-t border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2]/95 dark:bg-[#111513]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] md:hidden lg:bottom-4 lg:left-1/2 lg:right-auto lg:-translate-x-1/2 lg:w-auto lg:min-w-[460px] lg:max-w-3xl lg:rounded-2xl lg:border lg:shadow-xl"
      >
        <div
          className={`mx-auto grid gap-1 px-2 py-1.5 sm:px-3 ${
            overflowItems.length > 0
              ? 'grid-cols-5'
              : primaryItems.length === 3
                ? 'grid-cols-3'
                : 'grid-cols-4'
          }`}
        >
          {primaryItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  item.onSelect();
                }}
                aria-current={item.active ? 'page' : undefined}
                className={`relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 rounded-xl px-2 sm:px-3.5 py-2 text-[11px] sm:text-xs font-semibold whitespace-nowrap ${
                  item.active
                    ? 'bg-[#2F684E] text-white'
                    : item.danger
                      ? 'text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30'
                      : 'text-[#3F4B44] dark:text-[#C5CFC9] hover:bg-[#EFECE4] dark:hover:bg-[#1B221E]'
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.badge !== undefined && (
                    <span
                      className={`sm:hidden rounded-md px-1 py-0.2 font-mono-tabular text-[10px] font-bold leading-tight ${
                        item.active
                          ? 'bg-white/25 text-white'
                          : 'bg-[#2F684E]/15 text-[#2F684E] dark:text-[#7EC49E]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-full">{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className={`hidden sm:inline-block rounded-md px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold ${
                      item.active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#2F684E]/15 text-[#2F684E] dark:text-[#7EC49E]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          {overflowItems.length > 0 && (
            <button
              type="button"
              onClick={() => setDrawerOpen((prev) => !prev)}
              aria-expanded={drawerOpen}
              className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 rounded-xl px-2 sm:px-3.5 py-2 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                drawerOpen || hasOverflowActive
                  ? 'bg-[#1D2420] text-white dark:bg-[#2F684E]'
                  : 'text-[#3F4B44] dark:text-[#C5CFC9] hover:bg-[#EFECE4] dark:hover:bg-[#1B221E]'
              }`}
            >
              <MoreHorizontal className="h-4 w-4 shrink-0" />
              <span>Plus</span>
            </button>
          )}
        </div>
      </nav>
    </>
  );
}
