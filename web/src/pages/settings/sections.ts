export type SettingsSection = { slug: string; label: string; testId: string };

/** Secciones de Ajustes, en orden. La primera es la de `/ajustes`. */
export const SETTINGS_SECTIONS: SettingsSection[] = [
  { slug: 'usuario', label: 'Mi usuario', testId: 'settings-nav-usuario' },
  { slug: 'almacenamiento', label: 'Almacenamiento', testId: 'settings-nav-almacenamiento' },
  { slug: 'sistema', label: 'Sistema', testId: 'settings-nav-sistema' },
  { slug: 'cuentas', label: 'Cuentas de Instagram', testId: 'settings-nav-cuentas' },
  { slug: 'agente-ia', label: 'Agente IA', testId: 'settings-nav-agente-ia' },
];
