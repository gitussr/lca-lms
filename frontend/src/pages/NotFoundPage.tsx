import type { JSX } from 'react';
import { Link } from 'react-router-dom';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import { CenteredScreen } from '../components/CenteredScreen.js';

export function NotFoundPage(): JSX.Element {
  return (
    <CenteredScreen>
      <Card sx={{ width: '100%', maxWidth: 420 }}>
        <CardContent sx={{ p: 4, '&:last-child': { pb: 4 } }}>
          <Typography variant="h6" component="h1">
            Page not found
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 3 }}>
            The page you were looking for does not exist.
          </Typography>
          <Button variant="contained" component={Link} to="/">
            Go home
          </Button>
        </CardContent>
      </Card>
    </CenteredScreen>
  );
}
