import Container from '@mui/material/Container';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Link as RouterLink } from 'react-router-dom';
import AccountSettingsForm from '../components/AccountSettingsForm';
import AdminSettingsForm from '../components/AdminSettingsForm';
import PageSection from '../components/PageSection';
import Prose from '../components/Prose';
import SectionPanel from '../components/SectionPanel';
import { useAuth } from '../auth/AuthContext';
import { ACCENT_WASH, LINK_ACCENT } from '../theme';
import { ROUTES } from '../routes';

/** Administrator-only section: user management and editable text settings. */
function AdminSection() {
  return (
    <>
      <SectionPanel component="section" aria-labelledby="admin-heading">
        <Typography id="admin-heading" variant="h5" component="h2" gutterBottom>
          Administration
        </Typography>
        <Prose>
          Manage who can access Audit Sector, maintain the organization-wide
          text shown throughout the application, and update your own account.
        </Prose>

        <Link
          component={RouterLink}
          to={ROUTES.manageUsers}
          aria-label="Manage Users"
          sx={{
            mt: 2,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 2,
            px: 2,
            py: 1.5,
            borderRadius: 1,
            border: 1,
            borderColor: 'divider',
            // Body-link treatment (accent at rest, underlined on hover) on a
            // bordered row instead of inline text. The hover wash uses the
            // shared accent tint so it matches the nav highlight; `action.hover`
            // would be teal next to an accent border.
            color: LINK_ACCENT,
            fontWeight: 600,
            '&:hover': {
              bgcolor: ACCENT_WASH,
              borderColor: LINK_ACCENT,
              textDecoration: 'underline',
            },
          }}
        >
          Manage Users
          <ChevronRightIcon sx={{ color: 'inherit' }} aria-hidden="true" />
        </Link>
      </SectionPanel>

      <AdminSettingsForm />
    </>
  );
}

/** Settings: general help and your own account for everyone, plus an admin-only section. */
export default function SettingsPage() {
  const { isAdmin } = useAuth();

  return (
    <Container maxWidth="lg">
      <PageSection id="settings" labelledBy="settings-heading" sx={{ pt: 6 }}>
        <Typography
          id="settings-heading"
          variant="h3"
          component="h1"
          gutterBottom
        >
          Settings
        </Typography>

        <Stack spacing={3}>
          <AccountSettingsForm />
          {/*
            The read-only Help panel was removed: the same text now lives on the
            homepage in "Help and Information", where it is actually read.
            Administrators still edit it here, in the admin section below.
          */}
          {isAdmin && <AdminSection />}
        </Stack>
      </PageSection>
    </Container>
  );
}
