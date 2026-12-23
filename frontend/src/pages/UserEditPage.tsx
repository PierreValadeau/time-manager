import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { useCurrentUser } from '../auth/auth-context';
import UserForm from '../components/UserForm';
import { Alert, Button, useToast } from '../components/ui';
import { ApiError } from '../lib/api';
import { ACCOUNT_PATH } from '../lib/navigation';
import { fullName } from '../lib/team';
import { errorMessage } from '../lib/team-management';
import {
  canDeleteUser,
  canEditUser,
  useDeleteUser,
  useUser,
  type ManagedUser,
} from '../lib/user-management';
import './teams.css';

function deletionError(error: unknown) {
  // 409: the account still manages a team
  if (error instanceof ApiError && error.status === 409)
    return (
      <>
        Ce compte gère encore une équipe. Confiez-la d’abord à un autre manager depuis la page{' '}
        <Link to="/equipes">Équipes</Link>, puis réessayez.
      </>
    );
  return errorMessage(error, 'La suppression a échoué. Réessayez.');
}

// Inline until the accessible modal exists (KAN-66), as on the team and account pages
function DeleteConfirmation({
  user,
  ref,
  onCancel,
}: {
  user: ManagedUser;
  ref: RefObject<HTMLDivElement | null>;
  onCancel: () => void;
}) {
  const titleId = useId();
  const navigate = useNavigate();
  const showToast = useToast();
  const remove = useDeleteUser(user.id, () => showToast(`Compte de ${fullName(user)} supprimé`));
  // Not called once the user has left the page
  const backToList = () => navigate('/utilisateurs', { replace: true });

  useEffect(() => ref.current?.focus(), [ref]);

  return (
    <div ref={ref} role="group" aria-labelledby={titleId} tabIndex={-1} className="team-confirm">
      <p id={titleId} className="team-text">
        Supprimer définitivement le compte de {fullName(user)} ? Cette action est irréversible.
      </p>
      <Alert tone="error">{remove.isError && deletionError(remove.error)}</Alert>
      <div className="team-actions">
        <Button loading={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: backToList })}>
          Confirmer la suppression
        </Button>
        {/* Cancelling would not stop a deletion already sent */}
        <Button variant="secondary" aria-disabled={remove.isPending} onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </div>
  );
}

function DeleteUser({ user }: { user: ManagedUser }) {
  const titleId = useId();
  const [confirming, setConfirming] = useState(false);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);

  return (
    <section className="card team-form" aria-labelledby={titleId}>
      <h2 id={titleId}>Supprimer le compte</h2>
      <p className="text-muted">
        Les informations personnelles sont effacées et la personne ne peut plus se connecter. Ses
        heures pointées sont conservées de façon anonyme.
      </p>
      <div className="team-actions">
        <Button
          ref={deleteRef}
          variant="secondary"
          aria-expanded={confirming}
          onClick={() => (confirming ? confirmRef.current?.focus() : setConfirming(true))}
        >
          Supprimer
        </Button>
      </div>
      {confirming && (
        <DeleteConfirmation
          user={user}
          ref={confirmRef}
          onCancel={() => {
            setConfirming(false);
            deleteRef.current?.focus();
          }}
        />
      )}
    </section>
  );
}

const backLink = <Link to="/utilisateurs">Retour aux utilisateurs</Link>;

function UserEditPage() {
  const me = useCurrentUser();
  const { id = '' } = useParams();
  const { data: user, isError, error, refetch } = useUser(id);

  const status = error instanceof ApiError ? error.status : 500;
  // 400: the id in the URL is not a UUID
  const missing = status === 404 || status === 400;
  // Any other failed refresh (429, 500…) keeps the loaded account, and the form being filled in
  if (isError && (!user || missing || status === 403)) {
    return (
      <div className="card team-error">
        <Alert tone="error">
          {missing && 'Ce compte n’existe pas ou a été supprimé.'}
          {status === 403 && 'Vous n’avez pas accès à ce compte.'}
          {!missing && status !== 403 && 'Impossible de charger le compte.'}
        </Alert>
        {!missing && status !== 403 && (
          <Button variant="secondary" onClick={() => refetch()}>
            Réessayer
          </Button>
        )}
        {backLink}
      </div>
    );
  }
  if (!user)
    return (
      <p role="status" className="card text-muted">
        Chargement du compte…
      </p>
    );

  if (user.id === me.id) return <Navigate to={ACCOUNT_PATH} replace />;
  // Address typed by hand: the list only links to the accounts that can be edited
  if (!canEditUser(me, user))
    return (
      <div className="card team-error">
        <p>Vous ne pouvez modifier que les employés de vos équipes.</p>
        {backLink}
      </div>
    );

  return (
    <div key={user.id} className="teams">
      <p>{backLink}</p>
      <UserForm user={user} />
      {canDeleteUser(me, user) && <DeleteUser user={user} />}
    </div>
  );
}

export default UserEditPage;
