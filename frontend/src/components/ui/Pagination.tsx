import Button from './Button';
import './Pagination.css';

export type PaginationProps = {
  label: string;
  page: number;
  limit: number;
  total: number;
  onChange: (page: number) => void;
};

function Pagination({ label, page, limit, total, onChange }: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / limit));
  if (pageCount === 1 && page === 1) return null;

  return (
    <nav aria-label={label} className="pagination">
      <Button
        variant="secondary"
        // aria-disabled: reaching an end must not drop the keyboard focus
        aria-disabled={page <= 1}
        onClick={() => onChange(Math.min(page - 1, pageCount))}
      >
        Précédent
      </Button>
      <span role="status">
        Page {page} sur {pageCount}
      </span>
      <Button
        variant="secondary"
        aria-disabled={page >= pageCount}
        onClick={() => onChange(page + 1)}
      >
        Suivant
      </Button>
    </nav>
  );
}

export default Pagination;
