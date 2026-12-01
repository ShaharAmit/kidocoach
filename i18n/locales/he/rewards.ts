import type { Messages } from '../../index';

export const rewards: Messages['rewards'] = {
  titleFor: 'הפרסים של {name}',
  loading: 'טוען פרסים...',
  todaysJourney: 'המסע של היום',
  noRoutine: 'עדיין לא הוגדרה שגרה',
  noRoutineHint: 'השלימו את ההגדרה כדי להתחיל לצבור כוכבים!',
  howToEarnTitle: '💡 איך צוברים כוכבים',
  howToEarnBody: 'משלימים את פעילויות הבוקר והערב, צוברים כוכבים ופותחים רמות חדשות!',

  morningActivities: 'פעילויות הבוקר',
  eveningActivities: 'פעילויות הערב',
  segmentComplete: '✓ הושלם!',
  completedOfTotal: '{completed} מתוך {total} הושלמו',

  starsLabel: '⭐ כוכבים',
  level_Beginner: 'מתחילים',
  level_Explorer: 'חוקרים',
  level_Champion: 'אלופים',
  level_Superstar: 'כוכבי-על',
  nextLevel: 'הרמה הבאה: {level}',
  starsToNext_one: 'עוד כוכב אחד לרמה הבאה',
  starsToNext_other: 'עוד {count} כוכבים לרמה הבאה',
};
