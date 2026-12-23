import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../lib/api';
import { useTeam, type Team } from '../lib/team-management';
import { Alert, Button } from './ui';

// Loads the team of the URL, with the loading and error states shared by the detail and edit pages
export default function TeamLoader({ id, children }: { id: string; children: (team: Team) => ReactNode }) {
  const team = useTeam(id);

  const status = team.error instanceof ApiError ? team.error.status : 500;
  // 400: the id in the URL is not a UUID
  const missing = status === 404 || status === 400;
  // Any other failed refresh (429, 500…) keeps the loaded team, and the form being filled in
  if (team.isError && (!team.data || missing || status === 403)) {
    return (
      <div className="card team-error">
        <Alert tone="error">
          {missing && 'Cette équipe n’existe pas ou a été supprimée.'}
          {status === 403 && 'Vous ne faites pas partie de cette équipe.'}
          {!missing && status !== 403 && 'Impossible de charger l’équipe.'}
        </Alert>
        {!missing && status !== 403 && (
          <Button variant="secondary" onClick={() => team.refetch()}>
            Réessayer
          </Button>
        )}
        <Link to="/equipes">Retour aux équipes</Link>
      </div>
    );
  }
  if (!team.data)
    return (
      <p role="status" className="card text-muted">
        Chargement de l’équipe…
      </p>
    );
  return children(team.data);
}
