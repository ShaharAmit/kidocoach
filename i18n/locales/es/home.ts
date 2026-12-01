import type { Messages } from '../../index';

export const home: Messages['home'] = {
  loadingRoutines: 'Cargando rutinas...',
  loadFailed: 'No se pudieron cargar las rutinas.',
  noRoutine: 'No se encontró ninguna rutina.',
  createRoutine: 'Crear rutina',
  childRoutinesA11y: 'Rutinas de {name}',
  progressCount: '{done} / {total}',
  preparingMedia: 'Preparando los videos...',
  emptyTitle: 'Aún no hay actividades',
  emptyHintOnline: 'Toca + para añadir actividades a esta rutina.',
  emptyHintOffline: 'Conéctate a internet para añadir actividades.',
  backToActivities: 'Volver a las actividades',
};
