import React from 'react';
import { Stack } from 'expo-router';
import { useT } from '../../hooks/useT';

export default function OnboardingLayout() {
  const t = useT();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: '#1E2B39' },
        headerTintColor: '#FFF',
        headerTitleStyle: { fontWeight: '700' },
      }}
    >
      <Stack.Screen name="welcome" options={{ title: t('onboarding.welcomeTitle'), headerShown: false }} />
      <Stack.Screen
        name="questionnaire"
        options={{ title: t('onboarding.setupTitle'), headerShown: false }}
      />
    </Stack>
  );
}
