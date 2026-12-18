export type GuideVariant = 'morning' | 'bedtime' | 'visual';

export type GuideFaq = { q: string; a: string };

// Shared by the guide pages and the build-time prerender/JSON-LD in vite.config.ts.
export const GUIDE_FAQS: Record<GuideVariant, GuideFaq[]> = {
  morning: [
    {
      q: 'How long does a typical KidoCoach morning routine take?',
      a: 'Parents set their child’s wake-up time and natural morning pace during the 2-minute setup. Most morning routines run between 20 and 35 minutes across 4 to 6 bite-sized activities.',
    },
    {
      q: 'Does KidoCoach work if our Wi-Fi is spotty in the morning?',
      a: 'Yes. The KidoCoach mobile app pre-downloads your child’s avatar videos and personalized name audio tracks in advance so routines start reliably offline.',
    },
  ],
  bedtime: [
    {
      q: 'Is the evening voice coach calmer than the morning coach?',
      a: 'Yes. Evening routines automatically use a warm, calm voice delivery designed to help children wind down rather than rev up before bed.',
    },
    {
      q: 'Can we use KidoCoach for both morning and bedtime routines?',
      a: 'Yes! One parent account configures both your morning wake-up schedule and your evening bedtime schedule across iOS, Android, and Web.',
    },
  ],
  visual: [
    {
      q: 'How does KidoCoach support kids who get easily distracted?',
      a: 'During setup, you can choose your child’s natural pace (such as "slow and dreamy" or "easily distracted") and support level. KidoCoach adjusts routine composition and voice tone to match. (Note: KidoCoach is an educational family habit tool, not a medical or clinical device.)',
    },
    {
      q: 'Can my child try a routine preview right now?',
      a: 'Yes—use the interactive routine preview below to test your child’s name and wake-up schedule. To get the full app at launch, join Early Access on the home page.',
    },
  ],
};
