import { useState } from 'react';

// Form field state: follows the server value until the user edits the field
export function useServerValue(serverValue: string) {
  const [value, setValue] = useState(serverValue);
  const [synced, setSynced] = useState(serverValue);
  if (serverValue !== synced) {
    setSynced(serverValue);
    if (value === synced) setValue(serverValue);
  }
  return [value, setValue] as const;
}
