import { useLandscapeTablet } from '@/hooks/useLandscapeTablet';
import { Box, useMediaQuery, useTheme } from '@mui/material';
import * as React from 'react';
import { LAYOUT } from './layoutTokens';

type ShellViewportMode = 'fixed' | 'adaptive';

type Props = {
  header?: React.ReactNode;
  activity?: React.ReactNode;
  sidebar?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  mainId?: string;
  isKioskLayout?: boolean;

  /** 外側レイアウトの幅制御（必要なら上書き） */
  activityWidth?: number;
  sidebarWidth?: number;

  /** メインの「内側コンテナ」制御（ワイド画面で散らばらせない） */
  contentMaxWidth?: number; // default 1200
  contentPaddingX?: number; // default 16
  contentPaddingY?: number; // default 16
  contentPaddingBottom?: number;
  viewportHeight?: string;
  viewportMode?: ShellViewportMode;
};

export function AppShellV2({
  header,
  activity,
  sidebar,
  footer,
  children,
  activityWidth,
  sidebarWidth,
  contentMaxWidth = 1200,
  contentPaddingX = 16,
  contentPaddingY = 16,
  contentPaddingBottom,
  viewportHeight = '100dvh',
  viewportMode = 'fixed',
  mainId = 'app-main-content',
  isKioskLayout = false,
}: Props) {
  const mainRef = React.useRef<HTMLElement>(null);
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down('sm'));
  const isLandscapeTablet = useLandscapeTablet();
  const fitKioskColumn = isKioskLayout && isLandscapeTablet;

  const headerH = header ? (isPhone ? LAYOUT.headerH.xs : LAYOUT.headerH.md) : 0;
  const footerH = isPhone ? LAYOUT.footerH.xs : LAYOUT.footerH.md;
  const activityW = activityWidth ?? LAYOUT.activityW;
  const sidebarW = sidebarWidth ?? (isPhone ? LAYOUT.sidebarW.xs : LAYOUT.sidebarW.md);

  // VS Code っぽい境界線（dark で沈みすぎるのを防ぐ）
  const borderColor =
    theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)';

  const showActivity = Boolean(activity) && activityW > 0;
  const showSidebar = Boolean(sidebar) && sidebarW > 0;
  const showFooter = Boolean(footer);

  return (
    <Box
      sx={{
        '--bottom-nav-height': '88px', // CSS variable for LandscapeFab positioning
        ...(viewportMode === 'fixed' ? { height: viewportHeight } : { minHeight: viewportHeight }),
        overflow: 'hidden',
        display: 'grid',
        gridTemplateAreas: `
          "header header header"
          "activity sidebar main"
          "footer footer footer"
        `,
        gridTemplateRows: `${headerH}px minmax(0, 1fr) ${showFooter ? `${footerH}px` : '0px'}`,
        gridTemplateColumns: `${showActivity ? `${activityW}px` : '0px'} ${showSidebar ? `${sidebarW}px` : '0px'} 1fr`,
        bgcolor: 'background.default',
      }}
    >
      <Box
        component="a"
        href={`#${mainId}`}
        data-testid="skip-to-main-link"
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
        sx={{
          position: 'fixed',
          top: 8,
          left: 8,
          zIndex: theme.zIndex.tooltip,
          transform: 'translateY(calc(-100% - 16px))',
          bgcolor: 'background.paper',
          color: 'text.primary',
          px: 2,
          py: 1,
          '&:focus': {
            transform: 'none',
            outline: '3px solid currentColor',
            outlineOffset: 2,
          },
        }}
      >
        メインコンテンツへ移動
      </Box>

      {/* Header */}
      <Box
        sx={{
          gridArea: 'header',
          gridColumn: '1 / -1',
          height: `${headerH}px`,
          minHeight: 0,
          borderBottom: `1px solid ${borderColor}`,
          display: header ? 'flex' : 'none',
          alignItems: 'stretch',
          px: 0,
        }}
      >
        {header}
      </Box>

      {/* Activity */}
      <Box
        sx={{
          gridArea: 'activity',
          minHeight: 0,
          borderRight: showActivity ? `1px solid ${borderColor}` : 'none',
          display: showActivity ? 'flex' : 'none',
          flexDirection: 'column',
          alignItems: 'center',
          py: 1,
          gap: 1,
        }}
      >
        {activity}
      </Box>

      {/* Sidebar */}
      <Box
        sx={{
          gridArea: 'sidebar',
          minHeight: 0,
          borderRight: showSidebar ? `1px solid ${borderColor}` : 'none',
          display: showSidebar ? 'block' : 'none',
          overflow: 'auto',
          overscrollBehavior: 'contain',
          WebkitOverflowScrolling: 'touch',
          // adaptive モードでもサイドバーをビューポート内に固定
          ...(viewportMode === 'adaptive' && {
            position: 'sticky',
            top: 0,
            alignSelf: 'start',
            maxHeight: `calc(100dvh - ${headerH}px - ${showFooter ? footerH : 0}px)`,
          }),
        }}
      >
        {sidebar}
      </Box>

      {/* Main (only scroll here) */}
      <Box
        component="main"
        ref={mainRef}
        id={mainId}
        tabIndex={-1}
        sx={{
          gridArea: 'main',
          '&:focus-visible': { outline: '2px solid currentColor', outlineOffset: -2 },
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          overscrollBehavior: 'contain',
          WebkitOverflowScrolling: 'touch',
          backgroundColor: 'background.default',
          ...(isLandscapeTablet && {
            maxWidth: 1200,
            margin: '0 auto',
          }),
          ...(fitKioskColumn && { width: '100%', maxWidth: '100%', minWidth: 0 }),
        }}
      >
        {/* ✅ メイン内側コンテナ層（ワイドで散らばらせない） */}
        <Box
          sx={{
            maxWidth: fitKioskColumn ? `min(100%, ${contentMaxWidth}px)` : `${contentMaxWidth}px`,
            ...(fitKioskColumn && { width: '100%', minWidth: 0, boxSizing: 'border-box' }),
            mx: 'auto',
            px: `${contentPaddingX}px`,
            py: `${contentPaddingY}px`,
            pb: contentPaddingBottom !== undefined
              ? `${contentPaddingBottom}px`
              : showFooter
                ? `calc(${contentPaddingY}px + ${footerH}px)`
                : `${contentPaddingY}px`,
          }}
        >
          {children}
        </Box>
      </Box>

      {/* Footer */}
      <Box
        sx={{
          gridArea: 'footer',
          minHeight: showFooter ? footerH : 0,
          borderTop: showFooter ? `1px solid ${borderColor}` : 'none',
          display: showFooter ? 'flex' : 'none',
          alignItems: 'center',
          overflow: 'hidden',
        }}
      >
        {footer}
      </Box>
    </Box>
  );
}
