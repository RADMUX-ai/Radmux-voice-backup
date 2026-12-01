import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OperatorNavKey } from '../../types/workspace.ts';

export type PortalSubRoute =
  | 'home'
  | 'chat'
  | 'voice'
  | 'conversations'
  | 'tickets'
  | 'notifications'
  | 'memories'
  | 'profile';

export type ParsedAppRoute =
  | { readonly kind: 'gateway'; readonly pathname: string }
  | { readonly kind: 'admin_login'; readonly pathname: string }
  | {
      readonly kind: 'admin_workspace';
      readonly pathname: string;
      readonly navKey: OperatorNavKey;
    }
  | {
      readonly kind: 'portal_login';
      readonly pathname: string;
      readonly tenantSlug: string;
    }
  | {
      readonly kind: 'portal_app';
      readonly pathname: string;
      readonly tenantSlug: string;
      readonly subRoute: PortalSubRoute;
    };

const ADMIN_SLUG_TO_NAV: Record<string, OperatorNavKey> = {
  overview: 'overview',
  conversations: 'conversations',
  customers: 'customers',
  tickets: 'tickets',
  knowledge: 'knowledge',
  assistant: 'assistant',
  channels: 'channels',
  widget: 'channels',
  voice: 'channels',
  integrations: 'channels',
  team: 'team',
  analytics: 'analytics',
  settings: 'settings',
  health: 'health',
  identity: 'identity',
};

const PORTAL_SLUG_TO_SUBROUTE: Record<string, PortalSubRoute> = {
  home: 'home',
  chat: 'chat',
  voice: 'voice',
  conversations: 'conversations',
  tickets: 'tickets',
  notifications: 'notifications',
  memories: 'memories',
  profile: 'profile',
};

export function parseAppRoute(rawPathname: string): ParsedAppRoute {
  const cleaned = (rawPathname || '/').split('?')[0].replace(/\/+$/, '') || '/';

  if (cleaned === '/') {
    return { kind: 'gateway', pathname: '/' };
  }

  if (cleaned === '/admin/login') {
    return { kind: 'admin_login', pathname: '/admin/login' };
  }

  if (cleaned === '/admin' || cleaned.startsWith('/admin/')) {
    const seg = cleaned.slice('/admin/'.length).split('/')[0] || 'overview';
    const navKey = ADMIN_SLUG_TO_NAV[seg] ?? 'overview';
    return {
      kind: 'admin_workspace',
      pathname: `/admin/${navKey}`,
      navKey,
    };
  }

  if (cleaned === '/portal' || cleaned.startsWith('/portal/')) {
    const parts = cleaned === '/portal' ? [] : cleaned.slice('/portal/'.length).split('/').filter(Boolean);
    const firstPart = parts[0] || '';
    const isReservedPortalAction =
      firstPart === 'login' || Object.prototype.hasOwnProperty.call(PORTAL_SLUG_TO_SUBROUTE, firstPart);
    const tenantSlug = !firstPart || isReservedPortalAction ? 'arasb-diesel' : firstPart;
    const actionOrSub = isReservedPortalAction ? firstPart : parts[1] || 'chat';

    if (actionOrSub === 'login') {
      return {
        kind: 'portal_login',
        pathname: `/portal/${tenantSlug}/login`,
        tenantSlug,
      };
    }

    const subRoute = PORTAL_SLUG_TO_SUBROUTE[actionOrSub] ?? 'chat';
    return {
      kind: 'portal_app',
      pathname: `/portal/${tenantSlug}/${subRoute}`,
      tenantSlug,
      subRoute,
    };
  }

  return { kind: 'gateway', pathname: '/' };
}

export function getAdminPathForNav(navKey: OperatorNavKey): string {
  if (navKey === 'widget' || navKey === 'voice' || navKey === 'integrations') {
    return '/admin/channels';
  }
  return `/admin/${navKey}`;
}

export function getPortalPathForNav(tenantSlug: string, subRoute: PortalSubRoute): string {
  const safeSlug = tenantSlug.trim() || 'arasb-diesel';
  return `/portal/${safeSlug}/${subRoute}`;
}

export function useAppRouter() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/',
  );

  useEffect(() => {
    const handlePopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((nextPath: string, options?: { replace?: boolean }) => {
    if (typeof window === 'undefined') return;
    const normalized = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
    if (options?.replace) {
      window.history.replaceState({}, '', normalized);
    } else {
      window.history.pushState({}, '', normalized);
    }
    setPathname(normalized);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const route = useMemo(() => parseAppRoute(pathname), [pathname]);

  return {
    pathname,
    route,
    navigate,
  };
}
