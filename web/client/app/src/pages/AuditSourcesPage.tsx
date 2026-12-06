import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import TaskAltOutlinedIcon from '@mui/icons-material/TaskAltOutlined';
import UpdateOutlinedIcon from '@mui/icons-material/UpdateOutlined';
import FeatureCard from '../components/FeatureCard';
import FeatureGrid from '../components/FeatureGrid';
import PageSection from '../components/PageSection';
import ScanFrequencyForm from '../components/ScanFrequencyForm';
import ScheduleTable from '../components/ScheduleTable';
import { useAuth } from '../auth/AuthContext';

const features = [
  {
    icon: <AddCircleOutlineIcon color="primary" fontSize="large" aria-hidden="true" />,
    title: 'Register a source',
    description:
      'Add a supported collection page and choose how often Audit Sector checks it for new reports.',
  },
  {
    icon: <UpdateOutlinedIcon color="primary" fontSize="large" aria-hidden="true" />,
    title: 'Watch progress',
    description:
      'See what the scanner is doing right now — how many reports it found, downloaded, and processed.',
  },
  {
    icon: <TaskAltOutlinedIcon color="primary" fontSize="large" aria-hidden="true" />,
    title: 'Adjust or remove',
    description:
      'Administrators can change how often a source is scanned, or remove one that is no longer needed.',
  },
];

/**
 * Sources and schedules: the scan configuration for the organization.
 *
 * Deliberately separate from `AuditReportsPage`. That page is about *reading*
 * reports; this one is about *what gets collected*. Keeping them together made
 * the reports page open with a registration form, pushing the report table far
 * below the fold for the far more common task of reading a report.
 */
export default function AuditSourcesPage() {
  const { user } = useAuth();

  return (
    <Container maxWidth="lg">
      <PageSection id="audit-sources" labelledBy="audit-sources-heading">
        <Typography
          id="audit-sources-heading"
          variant="h3"
          component="h1"
          gutterBottom
        >
          Sources &amp; Schedules
        </Typography>

        <FeatureGrid>
          {features.map((feature) => (
            <FeatureCard
              key={feature.title}
              icon={feature.icon}
              title={feature.title}
              description={feature.description}
            />
          ))}
        </FeatureGrid>

        {/* A different signed-in user gets fresh form values and feedback. */}
        <ScanFrequencyForm key={user?.username ?? 'anonymous'} />

        {/* Sits directly below the add form: what you just saved, and what the
            worker is currently watching, in one place. */}
        <ScheduleTable sx={{ mt: 3 }} />
      </PageSection>
    </Container>
  );
}
