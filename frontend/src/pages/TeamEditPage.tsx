import { Navigate, useParams } from 'react-router';
import { useCurrentUser } from '../auth/auth-context';
import TeamForm from '../components/TeamForm';
import TeamLoader from '../components/TeamLoader';
import { canManageTeam } from '../lib/team-management';
import './teams.css';

function TeamEditPage() {
  const user = useCurrentUser();
  const { id = '' } = useParams();

  return (
    <TeamLoader id={id}>
      {team =>
        canManageTeam(user, team) ? (
          <TeamForm key={team.id} team={team} />
        ) : (
          <Navigate to={`/equipes/${team.id}`} replace />
        )
      }
    </TeamLoader>
  );
}

export default TeamEditPage;
