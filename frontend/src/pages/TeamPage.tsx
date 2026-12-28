import { useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ROLE_LABELS, useCurrentUser } from '../auth/auth-context';
import SearchForm from '../components/SearchForm';
import TeamLoader from '../components/TeamLoader';
import { Alert, Button, ConfirmDialog, Table, useToast, type TableColumn } from '../components/ui';
import { fullName, type Person } from '../lib/team';
import { formatDuration } from '../lib/time';
import {
  canManageTeam,
  errorMessage,
  useDeleteTeam,
  useTeamMember,
  useUserSearch,
  type Team,
} from '../lib/team-management';
import './teams.css';

function DeleteConfirmation({ team, onClose }: { team: Team; onClose: () => void }) {
  const navigate = useNavigate();
  const showToast = useToast();
  const remove = useDeleteTeam(team.id, () => showToast(`Équipe ${team.name} supprimée`));
  // Not called once the user has left the page
  const backToList = () => navigate('/equipes', { replace: true });

  return (
    <ConfirmDialog
      title={`Supprimer définitivement l’équipe « ${team.name} » ?`}
      confirmLabel="Confirmer la suppression"
      loading={remove.isPending}
      error={remove.isError && errorMessage(remove.error, 'La suppression a échoué. Réessayez.')}
      onConfirm={() => remove.mutate(undefined, { onSuccess: backToList })}
      onClose={onClose}
    >
      Les comptes et les heures de ses membres sont conservés.
    </ConfirmDialog>
  );
}

function TeamInfo({ team, canManage }: { team: Team; canManage: boolean }) {
  const titleId = useId();
  const user = useCurrentUser();
  const [confirming, setConfirming] = useState(false);

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId} className="team-text">
        {team.name}
      </h2>
      {team.description && <p className="team-text">{team.description}</p>}
      <p className="text-muted">
        Manager : {fullName(team.manager)}
        {team.manager.id === user.id && ' (vous)'}
      </p>
      <p className="text-muted">
        Pause méridienne :{' '}
        {team.breakMinutes ? formatDuration(team.breakMinutes) : 'aucune déduction automatique'}
      </p>
      {canManage && (
        <div className="team-actions">
          <Link to={`/equipes/${team.id}/modifier`} className="btn btn-primary">
            Modifier
          </Link>
          <Button variant="secondary" onClick={() => setConfirming(true)}>
            Supprimer
          </Button>
        </div>
      )}
      {canManage && confirming && <DeleteConfirmation team={team} onClose={() => setConfirming(false)} />}
    </section>
  );
}

function Members({ team, canManage }: { team: Team; canManage: boolean }) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const showToast = useToast();
  const remove = useTeamMember(team.id, 'remove', member => {
    showToast(`${fullName(member)} ne fait plus partie de l’équipe`);
    headingRef.current?.focus();
  });

  const columns: TableColumn<Person>[] = [{ key: 'name', header: 'Nom', render: fullName }];
  if (canManage) {
    columns.push({
      key: 'action',
      header: 'Action',
      align: 'end',
      render: member => (
        <Button
          variant="secondary"
          loading={remove.isPending}
          onClick={() => remove.mutate(member)}
        >
          Retirer <span className="visually-hidden">{fullName(member)}</span>
        </Button>
      ),
    });
  }

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        Membres ({team.members.length})
      </h2>
      <Alert tone="error">
        {remove.isError && errorMessage(remove.error, 'Le retrait a échoué. Réessayez.')}
      </Alert>
      <Table
        caption="Membres de l’équipe"
        columns={columns}
        rows={team.members}
        getRowKey={member => member.id}
        emptyMessage="Cette équipe n’a aucun membre."
      />
    </section>
  );
}

function AddMembers({ team }: { team: Team }) {
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const showToast = useToast();
  const [search, setSearch] = useState('');
  const users = useUserSearch(search);
  const add = useTeamMember(team.id, 'add', user => {
    showToast(`${fullName(user)} fait maintenant partie de l’équipe`);
    inputRef.current?.focus();
  });

  const memberIds = new Set(team.members.map(member => member.id));
  // The API refuses the admin as a member
  const candidates = users.data?.data.filter(user => user.role !== 'admin');
  const hasMore = users.data !== undefined && users.data.meta.total > users.data.data.length;

  let status = '';
  if (users.isFetching && !candidates) status = 'Recherche en cours…';
  else if (candidates?.length === 0) status = `Aucun utilisateur ne correspond à « ${search} ».`;
  else if (candidates && hasMore)
    status = 'Seuls les premiers résultats sont affichés : précisez la recherche.';
  else if (candidates) status = `${candidates.length} résultat${candidates.length > 1 ? 's' : ''}`;

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId}>Ajouter des membres</h2>
      <SearchForm
        label="Rechercher un utilisateur"
        hint="Prénom ou nom."
        inputRef={inputRef}
        onSearch={next => {
          add.reset();
          if (next && next === search) void users.refetch();
          else setSearch(next);
        }}
      />
      <p role="status" className="text-muted">
        {status}
      </p>
      <Alert tone="error">
        {users.isError
          ? 'La recherche a échoué. Réessayez.'
          : add.isError && errorMessage(add.error, 'L’ajout a échoué. Réessayez.')}
      </Alert>
      {candidates && candidates.length > 0 && (
        <ul className="team-candidates">
          {candidates.map(user => (
            <li key={user.id}>
              <span>
                {fullName(user)} <span className="text-muted">({ROLE_LABELS[user.role]})</span>
              </span>
              {memberIds.has(user.id) ? (
                <span className="text-muted">Déjà membre</span>
              ) : (
                <Button
                  variant="secondary"
                  loading={add.isPending}
                  onClick={() => add.mutate(user)}
                >
                  Ajouter <span className="visually-hidden">{fullName(user)}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TeamPage() {
  const user = useCurrentUser();
  const { id = '' } = useParams();

  return (
    <TeamLoader id={id}>
      {team => {
        const canManage = canManageTeam(user, team);
        return (
          <div key={team.id} className="teams">
            <p>
              <Link to="/equipes">Retour aux équipes</Link>
            </p>
            <TeamInfo team={team} canManage={canManage} />
            <Members team={team} canManage={canManage} />
            {canManage && <AddMembers team={team} />}
          </div>
        );
      }}
    </TeamLoader>
  );
}

export default TeamPage;
