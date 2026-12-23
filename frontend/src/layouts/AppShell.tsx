import { useState } from 'react';
import type { ElementType, JSX } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Divider from '@mui/material/Divider';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Typography from '@mui/material/Typography';
import { changePasswordPathForRole } from '../auth/types.js';
import { useAuth } from '../auth/useAuth.js';
import { KIND_ACCENT } from '../theme/accents.js';
import { Wordmark } from '../components/Wordmark.js';

export interface NavItem {
  to: string;
  label: string;
  /** An icon component from `components/icons.tsx`. */
  icon: ElementType;
  /** What the page is about; gives the item its colour. */
  kind: keyof typeof KIND_ACCENT;
  /** `end` matches the path exactly (used for index routes). */
  end?: boolean;
}

export interface AppShellProps {
  /** Role name shown next to the user, e.g. "Student". */
  area: string;
  nav?: NavItem[];
}

const SIDEBAR_WIDTH = 224;
const BOTTOM_NAV_HEIGHT = 60;

const initials = (fullName: string): string => {
  const words = fullName.trim().split(/\s+/);
  return (
    (words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
};

/** The signed-in user; opens a menu with change password and sign out. */
function AccountMenu({ area }: { area: string }): JSX.Element | null {
  const { user, logout } = useAuth();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  if (!user) return null;

  // On success the auth state flips to unauthenticated and the route guard
  // sends the browser to /login; this component unmounts.
  const signOut = async (): Promise<void> => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <>
      <ButtonBase
        aria-label={`Account menu for ${user.fullName}`}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{
          gap: 1.25,
          p: { xs: 0.5, md: 1 },
          borderRadius: '10px',
          textAlign: 'left',
          justifyContent: 'flex-start',
          width: { md: '100%' },
          '&:hover, &.Mui-focusVisible': { bgcolor: 'm3.surfaceContainerHigh' },
        }}
      >
        <Avatar
          sx={{
            width: 32,
            height: 32,
            fontSize: 12.5,
            fontWeight: 700,
            bgcolor: 'm3.inverseSurface',
            color: 'm3.inverseOnSurface',
          }}
        >
          {initials(user.fullName)}
        </Avatar>
        <Box sx={{ minWidth: 0, display: { xs: 'none', md: 'block' } }}>
          <Typography variant="subtitle2" component="span" noWrap sx={{ display: 'block' }}>
            {user.fullName}
          </Typography>
          <Typography
            variant="caption"
            component="span"
            color="textSecondary"
            data-testid="shell-area"
            sx={{ display: 'block' }}
          >
            {area}
          </Typography>
        </Box>
      </ButtonBase>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        <Box component="li" role="none" sx={{ px: 2, py: 1 }}>
          <Typography variant="subtitle2">{user.fullName}</Typography>
          <Typography variant="caption" color="textSecondary">
            {user.email}
          </Typography>
        </Box>
        <Divider component="li" sx={{ mb: 0.5 }} />
        <MenuItem
          component={Link}
          to={changePasswordPathForRole(user.role)}
          onClick={() => setAnchor(null)}
        >
          Change password
        </MenuItem>
        <MenuItem disabled={signingOut} onClick={() => void signOut()}>
          Sign out
        </MenuItem>
      </Menu>
    </>
  );
}

/**
 * Common frame for every authenticated area: name, navigation and account in
 * a sidebar, with an <Outlet> for the page. On phones and small tablets the
 * same elements become a slim top bar and a navigation bar at the bottom,
 * within reach of a thumb. Features plug their links into `nav`.
 */
export function AppShell({ area, nav = [] }: AppShellProps): JSX.Element {
  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: { md: 'grid' },
        gridTemplateColumns: `${SIDEBAR_WIDTH}px minmax(0, 1fr)`,
      }}
    >
      <Box
        component="header"
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: 'appBar',
          display: 'flex',
          flexDirection: { xs: 'row', md: 'column' },
          alignItems: { xs: 'center', md: 'stretch' },
          justifyContent: 'space-between',
          height: { xs: 52, md: '100vh' },
          px: { xs: 2, md: 1.5 },
          py: { md: 1.5 },
          bgcolor: 'background.default',
          borderColor: 'divider',
          borderStyle: 'solid',
          borderWidth: { xs: '0 0 1px', md: '0 1px 0 0' },
        }}
      >
        <Box sx={{ px: { md: 1 }, py: { md: 1.25 }, mb: { md: 1.5 } }}>
          <Wordmark />
        </Box>

        {nav.length > 0 ? (
          <Box
            component="nav"
            aria-label={`${area} navigation`}
            sx={{
              display: 'flex',
              flexDirection: { xs: 'row', md: 'column' },
              gap: { md: 0.25 },
              flexGrow: { md: 1 },
              position: { xs: 'fixed', md: 'static' },
              inset: { xs: 'auto 0 0 0', md: 'auto' },
              pb: { xs: 'env(safe-area-inset-bottom)', md: 0 },
              bgcolor: 'background.default',
              borderTop: { xs: 1, md: 0 },
              borderColor: { xs: 'divider', md: 'divider' },
            }}
          >
            {nav.map(({ to, label, icon: Icon, kind, end }) => (
              <ButtonBase
                key={to}
                component={NavLink}
                to={to}
                end={end}
                sx={{
                  flex: { xs: 1, md: 'none' },
                  flexDirection: { xs: 'column', md: 'row' },
                  justifyContent: { xs: 'center', md: 'flex-start' },
                  gap: { xs: 0.25, md: 1.25 },
                  height: { xs: BOTTOM_NAV_HEIGHT, md: 36 },
                  px: { md: 1 },
                  borderRadius: { md: '10px' },
                  color: 'text.secondary',
                  typography: 'button',
                  fontSize: { xs: 12, md: 14 },
                  '&:hover': { color: 'text.primary' },
                  '&.Mui-focusVisible': { bgcolor: 'm3.surfaceContainerHigh' },
                  '&.active': {
                    color: `accent.${KIND_ACCENT[kind]}.text`,
                    bgcolor: { md: `accent.${KIND_ACCENT[kind]}.tint` },
                  },
                }}
              >
                <Icon sx={{ fontSize: 20 }} />
                {label}
              </ButtonBase>
            ))}
          </Box>
        ) : null}

        <AccountMenu area={area} />
      </Box>

      <Box
        component="main"
        sx={{
          width: '100%',
          maxWidth: 1120,
          mx: 'auto',
          px: { xs: 2, sm: 3, lg: 4 },
          pt: { xs: 2.5, md: 3.5 },
          pb: { xs: `${BOTTOM_NAV_HEIGHT + 32}px`, md: 5 },
        }}
      >
        <Outlet />
      </Box>
    </Box>
  );
}
