import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { NavLinkPrefetch } from '@/components/NavLinkPrefetch';
import { PREFETCH_KEYS } from '@/prefetch/routes';

// The offline/online contrast tests the network guard and keyboard intent,
// independently of Dashboard's cold Vite module graph. The normal fixture
// still uses the real Dashboard and MUI importers.
const keyboardNetworkProbe = new URLSearchParams(window.location.search).get('keyboard-network-probe') === '1';
const preloadNetworkProbe = () => import('./prefetch-network-probe');

const RouterLocation = () => <output data-testid="fixture-location">{useLocation().pathname}</output>;

// These inexpensive, test-only links preserve coverage for the real component
// and importers after these prefetch bindings were removed from the app shell.
createRoot(document.getElementById('fixture')!).render(
  <MemoryRouter>
    <nav aria-label="Prefetch component fixture">
      <ul>
        <li><NavLinkPrefetch to="/dashboard" data-testid="fixture-dashboard"
          preloadKey={PREFETCH_KEYS.dashboard}
          preload={keyboardNetworkProbe ? preloadNetworkProbe : undefined}
          preloadKeys={keyboardNetworkProbe ? [] : [PREFETCH_KEYS.muiData, PREFETCH_KEYS.muiFeedback]}
          prefetchOnFocus={!keyboardNetworkProbe}
          prefetchOnViewport={false} meta={{ label: '運営状況' }}>運営状況</NavLinkPrefetch></li>
        <li><NavLinkPrefetch to="/audit" data-testid="fixture-audit" preloadKey={PREFETCH_KEYS.audit}
          prefetchOnViewport={false} prefetchOnFocus={false}>監査ログ</NavLinkPrefetch></li>
        <li style={{ marginTop: '140vh' }}><NavLinkPrefetch to="/admin/templates" data-testid="fixture-templates"
          preloadKey={PREFETCH_KEYS.adminTemplates} preloadKeys={[PREFETCH_KEYS.muiForms, PREFETCH_KEYS.muiOverlay]}
          meta={{ label: '管理テンプレート' }}>管理テンプレート</NavLinkPrefetch></li>
      </ul>
    </nav>
    <RouterLocation />
  </MemoryRouter>,
);
