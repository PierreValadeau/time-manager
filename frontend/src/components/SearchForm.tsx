import { useState, type FormEvent, type Ref } from 'react';
import { Button, TextField } from './ui';
import './SearchForm.css';

// Longest search the API accepts
const MAX_SEARCH_LENGTH = 100;

// Searches on submit, so the results never change while the user is typing
export default function SearchForm({
  label,
  hint,
  initialValue = '',
  inputRef,
  onSearch,
}: {
  label: string;
  hint?: string;
  initialValue?: string;
  inputRef?: Ref<HTMLInputElement>;
  onSearch: (search: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  // Follows the URL on back and forward without remounting the input, which would lose the focus
  const [syncedValue, setSyncedValue] = useState(initialValue);
  if (initialValue !== syncedValue) {
    setSyncedValue(initialValue);
    setValue(initialValue);
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSearch(value.trim());
  };

  return (
    <form role="search" aria-label={label} className="search-form" onSubmit={handleSubmit}>
      <TextField
        ref={inputRef}
        type="search"
        label={label}
        hint={hint}
        maxLength={MAX_SEARCH_LENGTH}
        autoComplete="off"
        value={value}
        onChange={event => setValue(event.target.value)}
      />
      <Button type="submit" variant="secondary">
        Rechercher
      </Button>
    </form>
  );
}
