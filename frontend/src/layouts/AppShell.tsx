import { useState } from 'react';
import type { JSX } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Stack from '@mui/material/Stack';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { changePasswordPathForRole } from '../auth/types.js';
import { useAuth } from '../auth/useAuth.js';

export interface NavItem {
  to: string;
  label: string;
  /** `end` matches the path exactly (used for index routes). */
  end?: boolean;
}

export interface AppShellProps {
  /** Role name shown in the header, e.g. "Student". */
  area: string;
  /** Primary navigation. Empty for now — features add their own links. */
  nav?: NavItem[];
}

/**
 * Common frame for every authenticated area: an M3 top app bar with the area
 * name and the signed-in user, a (currently empty) primary nav, and an
 * <Outlet> for the page. Individual features plug their links into `nav`.
 */
export function AppShell({ area, nav = [] }: AppShellProps): JSX.Element {
  const { user, logout } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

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
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <AppBar position="static">
        <Toolbar sx={{ gap: 2 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'baseline', flexGrow: 1 }}>
            <Typography variant="h6" component="span">
              LCA LMS
            </Typography>
            <Typography
              variant="body2"
              component="span"
              color="text.secondary"
              data-testid="shell-area"
            >
              {area}
            </Typography>
          </Stack>
          {user ? (
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                {user.fullName}
              </Typography>
              <Button component={Link} to={changePasswordPathForRole(user.role)}>
                Change password
              </Button>
              <Button variant="outlined" loading={signingOut} onClick={() => void signOut()}>
                Sign out
              </Button>
            </Stack>
          ) : null}
        </Toolbar>

        {nav.length > 0 ? (
          <Stack
            component="nav"
            aria-label={`${area} navigation`}
            direction="row"
            spacing={1}
            sx={{ px: 2, pb: 1 }}
          >
            {nav.map((item) => (
              <Button
                key={item.to}
                component={NavLink}
                to={item.to}
                end={item.end}
                sx={{
                  color: 'text.secondary',
                  '&.active': {
                    bgcolor: 'm3.secondaryContainer',
                    color: 'm3.onSecondaryContainer',
                  },
                }}
              >
                {item.label}
              </Button>
            ))}
          </Stack>
        ) : null}
      </AppBar>

      <Container component="main" maxWidth="lg" sx={{ flex: 1, py: 3 }}>
        <Outlet />
      </Container>
    </Box>
  );
}
