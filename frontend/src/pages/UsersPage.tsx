import { Link, useSearchParams } from 'react-router';
import { ROLE_LABELS, useCurrentUser, type User } from '../auth/auth-context';
import SearchForm from '../components/SearchForm';
import { Alert, Button, Pagination, Table, type TableColumn } from '../components/ui';
import { ACCOUNT_PATH } from '../lib/navigation';
import { fullName } from '../lib/team';
import { canEditUser, USERS_PAGE_SIZE, useUsers, type ManagedUser } from '../lib/user-management';
import './teams.css';

const PAGE_PARAM = 'page';
const SEARCH_PARAM = 'recherche';
const EMPTY = '-';

// aria-label rather than a hidden text: the links are read out of context, one per row
function UserAction({ me, user }: { me: User; user: ManagedUser }) {
  if (user.id === me.id) return <Link to={ACCOUNT_PATH}>Mon compte</Link>;
  if (!canEditUser(me, user)) return EMPTY;
  return (
    <Link to={`/utilisateurs/${user.id}/modifier`} aria-label={`Modifier ${fullName(user)}`}>
      Modifier
    </Link>
  );
}

const columnsFor = (me: User): TableColumn<ManagedUser>[] => [
  {
    key: 'name',
    header: 'Nom',
    render: user => (
      <span className="team-text">
        {fullName(user)}
        {user.id === me.id && ' (vous)'}
      </span>
    ),
  },
  {
    key: 'email',
    header: 'Email',
    secondary: true,
    render: user => <span className="team-text">{user.email ?? EMPTY}</span>,
  },
  { key: 'role', header: 'Rôle', render: user => ROLE_LABELS[user.role] },
  { key: 'action', header: 'Action', align: 'end', render: user => <UserAction me={me} user={user} /> },
];

function emptyMessage(search: string, total: number) {
  if (total > 0) return 'Cette page de la liste n’existe pas ou plus.';
  if (search) return `Aucun utilisateur ne correspond à « ${search} ».`;
  return 'Aucun utilisateur pour l’instant.';
}

function UsersPage() {
  const me = useCurrentUser();
  const [searchParams, setSearchParams] = useSearchParams();
  // The API refuses a longer search
  const search = searchParams.get(SEARCH_PARAM)?.trim().slice(0, 100) ?? '';
  const pageParam = Number(searchParams.get(PAGE_PARAM));
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const users = useUsers(page, search);

  const show = (nextPage: number, nextSearch: string) =>
    setSearchParams({
      ...(nextSearch && { [SEARCH_PARAM]: nextSearch }),
      ...(nextPage > 1 && { [PAGE_PARAM]: String(nextPage) }),
    });

  // Emptied while a search runs, so each result is announced (WCAG 4.1.3)
  let status = '';
  if (users.data && !users.isError && !users.isPlaceholderData) {
    const { data, meta } = users.data;
    // Same text as the table, so a page past the end is not announced as "no result"
    if (data.length === 0) status = emptyMessage(search, meta.total);
    else status = meta.total > 1 ? `${meta.total} utilisateurs trouvés` : '1 utilisateur trouvé';
  }

  let results;
  if (users.isError) {
    results = (
      <div className="team-error">
        <Alert tone="error">Impossible de charger les utilisateurs.</Alert>
        <Button variant="secondary" onClick={() => users.refetch()}>
          Réessayer
        </Button>
      </div>
    );
  } else if (!users.data) {
    results = (
      <p role="status" className="text-muted">
        Chargement des utilisateurs…
      </p>
    );
  } else {
    results = (
      <div className="teams-results" aria-busy={users.isPlaceholderData}>
        <Table
          caption="Liste des utilisateurs"
          columns={columnsFor(me)}
          rows={users.data.data}
          getRowKey={user => user.id}
          emptyMessage={
            // The rows still belong to the previous search or page
            users.isPlaceholderData
              ? 'Chargement des utilisateurs…'
              : emptyMessage(search, users.data.meta.total)
          }
        />
        {me.role === 'manager' && (
          <p className="field-hint">
            « {EMPTY} » : cette personne n’est pas un employé d’une de vos équipes. Vous ne pouvez
            pas modifier son compte.
          </p>
        )}
        <Pagination
          label="Pages de la liste des utilisateurs"
          page={page}
          limit={USERS_PAGE_SIZE}
          total={users.data.meta.total}
          onChange={next => show(next, search)}
        />
      </div>
    );
  }

  return (
    <div className="teams">
      <div className="teams-toolbar">
        <SearchForm
          label="Rechercher un utilisateur"
          // The API only searches the emails for the admin
          hint={me.role === 'admin' ? 'Prénom, nom ou email.' : 'Prénom ou nom.'}
          initialValue={search}
          onSearch={next => show(1, next)}
        />
        <Link to="/utilisateurs/nouveau" className="btn btn-primary">
          Nouvel utilisateur
        </Link>
      </div>
      <p role="status" className="visually-hidden">
        {status}
      </p>
      <div className="card">{results}</div>
    </div>
  );
}

export default UsersPage;
