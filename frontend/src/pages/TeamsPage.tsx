import { Link, useSearchParams } from 'react-router';
import { hasRole, MANAGER_ROLES, useCurrentUser, type User } from '../auth/auth-context';
import SearchForm from '../components/SearchForm';
import { Alert, Button, Pagination, Table, type TableColumn } from '../components/ui';
import { fullName, type TeamListItem } from '../lib/team';
import { TEAMS_PAGE_SIZE, useTeams } from '../lib/team-management';
import './teams.css';

const PAGE_PARAM = 'page';
const SEARCH_PARAM = 'recherche';

const columnsFor = (user: User): TableColumn<TeamListItem>[] => [
  {
    key: 'name',
    header: 'Équipe',
    render: team => (
      <Link to={`/equipes/${team.id}`} className="team-text">
        {team.name}
      </Link>
    ),
  },
  {
    key: 'manager',
    header: 'Manager',
    render: team => `${fullName(team.manager)}${team.manager.id === user.id ? ' (vous)' : ''}`,
  },
  { key: 'members', header: 'Membres', align: 'end', render: team => team.memberCount },
];

function emptyMessage(user: User, search: string, total: number) {
  if (total > 0) return 'Cette page de la liste n’existe pas ou plus.';
  if (search) return `Aucune équipe ne correspond à « ${search} ».`;
  return user.role === 'employee'
    ? 'Vous ne faites partie d’aucune équipe pour l’instant.'
    : 'Aucune équipe n’existe pour l’instant.';
}

function TeamsPage() {
  const user = useCurrentUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get(SEARCH_PARAM)?.trim().slice(0, 100) ?? '';
  const pageParam = Number(searchParams.get(PAGE_PARAM));
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const teams = useTeams(page, search);

  const show = (nextPage: number, nextSearch: string) =>
    setSearchParams({
      ...(nextSearch && { [SEARCH_PARAM]: nextSearch }),
      ...(nextPage > 1 && { [PAGE_PARAM]: String(nextPage) }),
    });

  // Emptied while a search runs, so each result is announced (WCAG 4.1.3)
  let status = '';
  if (teams.data && !teams.isError && !teams.isPlaceholderData) {
    const { data, meta } = teams.data;
    if (data.length === 0) status = 'Aucune équipe trouvée';
    else status = meta.total > 1 ? `${meta.total} équipes trouvées` : '1 équipe trouvée';
  }

  let results;
  if (teams.isError) {
    results = (
      <div className="team-error">
        <Alert tone="error">Impossible de charger les équipes.</Alert>
        <Button variant="secondary" onClick={() => teams.refetch()}>
          Réessayer
        </Button>
      </div>
    );
  } else if (!teams.data) {
    results = (
      <p role="status" className="text-muted">
        Chargement des équipes…
      </p>
    );
  } else {
    results = (
      <div className="teams-results" aria-busy={teams.isPlaceholderData}>
        <Table
          caption="Liste des équipes"
          columns={columnsFor(user)}
          rows={teams.data.data}
          getRowKey={team => team.id}
          emptyMessage={
            // The rows still belong to the previous search or page
            teams.isPlaceholderData
              ? 'Chargement des équipes…'
              : emptyMessage(user, search, teams.data.meta.total)
          }
        />
        <Pagination
          label="Pages de la liste des équipes"
          page={page}
          limit={TEAMS_PAGE_SIZE}
          total={teams.data.meta.total}
          onChange={next => show(next, search)}
        />
      </div>
    );
  }

  return (
    <div className="teams">
      <div className="teams-toolbar">
        <SearchForm
          label="Rechercher une équipe"
          initialValue={search}
          onSearch={next => show(1, next)}
        />
        {hasRole(user, MANAGER_ROLES) && (
          <Link to="/equipes/nouvelle" className="btn btn-primary">
            Nouvelle équipe
          </Link>
        )}
      </div>
      <p role="status" className="visually-hidden">
        {status}
      </p>
      <div className="card">{results}</div>
    </div>
  );
}

export default TeamsPage;
