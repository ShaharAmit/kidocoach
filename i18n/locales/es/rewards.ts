import type { Messages } from '../../index';

export const rewards: Messages['rewards'] = {
  titleFor: 'Premios de {name}',
  loading: 'Cargando premios...',
  todaysJourney: 'El camino de hoy',
  noRoutine: 'Aún no hay ninguna rutina',
  noRoutineHint: '¡Termina la configuración para empezar a ganar estrellas!',
  howToEarnTitle: '💡 Cómo ganar estrellas',
  howToEarnBody: '¡Completa tus actividades de la mañana y de la noche para ganar estrellas y desbloquear nuevos niveles!',

  morningActivities: 'Actividades de la mañana',
  eveningActivities: 'Actividades de la noche',
  segmentComplete: '✓ ¡Completado!',
  completedOfTotal: '{completed} / {total} completadas',

  starsLabel: '⭐ Estrellas',
  level_Beginner: 'Principiante',
  level_Explorer: 'Explorador',
  level_Champion: 'Campeón',
  level_Superstar: 'Superestrella',
  nextLevel: 'Siguiente: {level}',
  starsToNext_one: 'Falta {count} estrella para el siguiente nivel',
  starsToNext_other: 'Faltan {count} estrellas para el siguiente nivel',
};
