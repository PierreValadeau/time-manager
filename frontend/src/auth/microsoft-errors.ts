// ?erreur= values set by the backend when the Microsoft sign-in fails (KAN-19)
export const MICROSOFT_ERROR_MESSAGES: Record<string, string> = {
  microsoft_compte_inconnu:
    "Aucun compte n'est associé à ce compte Microsoft. Demandez à votre manager de créer votre compte avec cette adresse email.",
  microsoft_annule: 'Connexion Microsoft annulée.',
  microsoft: 'La connexion avec Microsoft a échoué. Réessayez ou connectez-vous par email.',
};

// Unknown codes get the generic message rather than nothing
export function microsoftErrorMessage(code: string | null): string {
  if (!code) return '';
  return MICROSOFT_ERROR_MESSAGES[code] ?? MICROSOFT_ERROR_MESSAGES.microsoft;
}
