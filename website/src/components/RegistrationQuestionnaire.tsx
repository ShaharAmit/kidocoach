import { useEffect, useState } from 'react';
import type { ChildProfile, QuestionnaireAnswers } from '../../../types';
import {
  BEDTIME_OPTIONS, HELP_OPTIONS, MASTERED_OPTIONS, MORNING_STUCK_OPTIONS, MOTIVATION_OPTIONS,
  SPEED_OPTIONS, WAKE_TIME_OPTIONS, toggleMulti, type QuestionnaireOption,
} from '../../../utils/questionnaire';
import { calculateAgeFromISO, isoDateYearsAgo } from '../../../utils/date';
import { isValidChildName } from '../../../utils/nameToken';
import { isMorningTime } from '../../../utils/timeOfDay';
import { saveRegistration } from '../services/registration';
import { setAnalyticsUserProperties, trackEvent } from '../services/analytics';
import { QUESTIONNAIRE_STEPS, questionnaireParams } from '../services/analyticsEvents';
import { Button, Card, Field, Notice } from './ui';

function Choices<T extends string>({ title, options, selected, onSelect, multi = false }: {
  title: string; options: QuestionnaireOption<T>[]; selected: T[]; onSelect: (key: T) => void; multi?: boolean;
}) {
  return <fieldset className="choice-group"><legend>{title}</legend>
    {multi && <p className="field-hint">Pick all that apply</p>}
    <div className="choice-list">
      {options.map((option) => {
        const checked = selected.includes(option.key);
        return <label className={`choice${checked ? ' is-selected' : ''}`} key={option.key}>
          <input type={multi ? 'checkbox' : 'radio'} name={title} checked={checked}
            onChange={() => onSelect(option.key)} />{option.label}
        </label>;
      })}
    </div>
  </fieldset>;
}

export default function RegistrationQuestionnaire({ uid, onSaved }: {
  uid: string; onSaved: (profile: ChildProfile) => void;
}) {
  const [step, setStep] = useState(0);
  const [childName, setChildName] = useState('');
  const [birthDate, setBirthDate] = useState(() => isoDateYearsAgo(6));
  const [answers, setAnswers] = useState<QuestionnaireAnswers>({});
  const [wakeTime, setWakeTime] = useState('07:00');
  const [bedtime, setBedtime] = useState('20:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const age = calculateAgeFromISO(birthDate);
  const name = childName.trim() || 'your child';
  const valid = [
    isValidChildName(childName) && age >= 2 && age <= 12,
    Boolean(answers.stuckPoints?.length), Boolean(answers.motivationStyle),
    Boolean(answers.masteredTasks?.length), Boolean(answers.helpLevel), Boolean(answers.morningSpeed),
    Boolean(wakeTime && bedtime && isMorningTime(wakeTime) && !isMorningTime(bedtime)),
  ][step];

  useEffect(() => {
    trackEvent(step === 0 ? 'questionnaire_start' : 'questionnaire_step', {
      step_number: step + 1, step_name: QUESTIONNAIRE_STEPS[step],
    });
  }, [step]);

  async function save() {
    if (busy || !valid) return;
    setBusy(true);
    setError('');
    try {
      const saved = await saveRegistration(uid, { childName, birthDate, answers, wakeTime, bedtime });
      trackEvent('questionnaire_complete', questionnaireParams({ age, answers, wakeTime, bedtime }));
      setAnalyticsUserProperties({ has_child_profile: 'yes' });
      onSaved(saved);
    } catch (failure) {
      console.warn('[Registration] Could not save setup:', failure);
      trackEvent('questionnaire_error', { step_name: QUESTIONNAIRE_STEPS[step] });
      setError(failure instanceof Error ? failure.message : 'Could not save setup. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const lastStep = QUESTIONNAIRE_STEPS.length - 1;
  return <Card>
    <h2>Set up your child&apos;s routine</h2>
    <p className="step-label">Step {step + 1} of {QUESTIONNAIRE_STEPS.length} · the same setup as the mobile app</p>
    <div className="progress" role="progressbar" aria-label="Setup progress"
      aria-valuemin={1} aria-valuemax={QUESTIONNAIRE_STEPS.length} aria-valuenow={step + 1}>
      <div className="progress-bar" style={{ width: `${((step + 1) / QUESTIONNAIRE_STEPS.length) * 100}%` }} />
    </div>
    <fieldset className="questionnaire-fields" disabled={busy}>
      {step === 0 && <div className="form">
        <Field label="What&apos;s their name?">
          <input value={childName} maxLength={30}
            onChange={(event) => setChildName(event.target.value)} autoComplete="off" />
        </Field>
        <Field label="Date of birth" hint="Ages 2-12">
          <input type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} />
        </Field>
      </div>}
      {step === 1 && <Choices title="Where do mornings usually get stuck?" options={MORNING_STUCK_OPTIONS}
        multi selected={answers.stuckPoints ?? []} onSelect={(key) => setAnswers((a) => ({
          ...a, stuckPoints: toggleMulti(a.stuckPoints, key, 'everything_negotiation'),
        }))} />}
      {step === 2 && <Choices title={`When ${name} is dragging their feet, what helps most?`} options={MOTIVATION_OPTIONS}
        selected={answers.motivationStyle ? [answers.motivationStyle] : []}
        onSelect={(key) => setAnswers((a) => ({ ...a, motivationStyle: key }))} />}
      {step === 3 && <Choices title={`Which activities does ${name} already handle like a pro?`} options={MASTERED_OPTIONS}
        multi selected={answers.masteredTasks ?? []} onSelect={(key) => setAnswers((a) => ({
          ...a, masteredTasks: toggleMulti(a.masteredTasks, key, 'none_yet'),
        }))} />}
      {step === 4 && <Choices title={`How much help does ${name} usually need in the morning?`} options={HELP_OPTIONS}
        selected={answers.helpLevel ? [answers.helpLevel] : []}
        onSelect={(key) => setAnswers((a) => ({ ...a, helpLevel: key }))} />}
      {step === 5 && <Choices title={`What's ${name}'s natural morning pace?`} options={SPEED_OPTIONS}
        selected={answers.morningSpeed ? [answers.morningSpeed] : []}
        onSelect={(key) => setAnswers((a) => ({ ...a, morningSpeed: key }))} />}
      {step === 6 && <div className="form">
        <Field label="Wake-up time">
          <input type="time" list="wake-times" value={wakeTime}
            onChange={(event) => setWakeTime(event.target.value)} />
        </Field>
        <datalist id="wake-times">{WAKE_TIME_OPTIONS.map((time) => <option key={time} value={time} />)}</datalist>
        <Field label="Bedtime">
          <input type="time" list="bed-times" value={bedtime}
            onChange={(event) => setBedtime(event.target.value)} />
        </Field>
        <datalist id="bed-times">{BEDTIME_OPTIONS.map((time) => <option key={time} value={time} />)}</datalist>
        <p className="field-hint">Your setup and routines will sync when you sign in to the mobile app. Notifications and
          offline media are prepared on your device, not in this browser.</p>
      </div>}
    </fieldset>
    {error && <Notice tone="error" role="alert">{error}</Notice>}
    <div className="btn-row questionnaire-actions">
      {step > 0 && <Button variant="secondary" size="lg" disabled={busy} onClick={() => setStep((value) => value - 1)}>Back</Button>}
      <Button size="lg" className="btn--grow" busy={busy} disabled={!valid}
        onClick={() => step === lastStep ? void save() : setStep((value) => value + 1)}>
        {busy ? 'Saving setup...' : step === lastStep ? "Let's go!" : 'Continue'}
      </Button>
    </div>
  </Card>;
}
