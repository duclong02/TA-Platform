'use client';
// FE-011 AC1/AC2 (and FE-012 AC1: the same form, starting empty, T-029): the talent's fields in
// groups: basics, contacts, experience, education, skills, certificates/awards, self-introduction
// and applications (position, date, channel, status, CV link). Consent is shown by the page.
import { useId, type ReactNode } from 'react';
import type { components } from '@tahub/contracts';
import { useTranslations } from '@/i18n';
import type { Sleep } from '@/shell/api/useApiQuery';
import {
  ChannelPicker,
  PositionPicker,
  ProvincePicker,
  StatusPicker,
} from '@/features/pickers/Pickers';
import { CheckboxField, PickerField, SelectField, TextArea, TextField } from './Fields';
import { OwnerPicker } from './OwnerPicker';
import { RepeatingGroup } from './RepeatingGroup';
import {
  DATE_PRECISIONS,
  EDUCATION_LEVELS,
  GENDERS,
  ITEM_KINDS,
  SKILL_CATEGORIES,
  type ApplicationDraft,
  type Skill,
  type Keyed,
  type TalentDraft,
} from './model';

type UserRef = components['schemas']['UserRef'];

/** Today in Asia/Ho_Chi_Minh as YYYY-MM-DD (D-09). */
export function todayInVietnam(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now);
}

function Picker({ render }: { render: (id: string) => ReactNode }) {
  const id = useId();
  return <PickerField>{render(id)}</PickerField>;
}

export function TalentForm({
  draft,
  onChange,
  owner,
  disabled,
  applicationExtra,
  beforeApplications,
  basicsHeader,
  maxApplications,
  sleep,
}: {
  draft: TalentDraft;
  onChange: (next: TalentDraft) => void;
  /** The saved owner (profile); none on create, where the owner is the caller. */
  owner?: UserRef;
  disabled?: boolean;
  /** Extra content per application (the CV link on the profile). */
  applicationExtra?: (application: Keyed<ApplicationDraft>) => ReactNode;
  /** Rendered between self-introduction and applications (the consent group, FE-011 AC1 order). */
  beforeApplications?: ReactNode;
  /** Shown at the top of the basics group (the profile's saved name, headline and owner). */
  basicsHeader?: ReactNode;
  /** At most this many applications (approve / resolve take one `application`). */
  maxApplications?: number;
  sleep?: Sleep;
}) {
  const t = useTranslations('talentProfile');
  const set = <K extends keyof TalentDraft>(key: K, value: TalentDraft[K]) =>
    onChange({ ...draft, [key]: value });

  return (
    <fieldset className="talent-form" disabled={disabled}>
      <section
        aria-labelledby="basics-title"
        className="profile-group"
        data-testid="section-basics"
      >
        {basicsHeader}
        <h2 id="basics-title">{t('basics')}</h2>
        <div className="field-grid">
          <TextField
            label={t('fullName')}
            testId="field-fullName"
            value={draft.fullName}
            onChange={(v) => set('fullName', v)}
            required
            maxLength={200}
          />
          <TextField
            label={t('headline')}
            testId="field-headline"
            value={draft.headline}
            onChange={(v) => set('headline', v)}
            maxLength={300}
          />
          <TextField
            label={t('birthDate')}
            testId="field-birthDate"
            type="date"
            value={draft.birthDate}
            onChange={(v) => set('birthDate', v)}
          />
          <SelectField
            label={t('birthDatePrecision')}
            value={draft.birthDatePrecision}
            onChange={(v) => v && set('birthDatePrecision', v)}
            options={DATE_PRECISIONS.map((p) => ({ value: p, label: t(`precision.${p}`) }))}
          />
          <SelectField
            label={t('gender')}
            testId="field-gender"
            value={draft.gender}
            onChange={(v) => v && set('gender', v)}
            options={GENDERS.map((g) => ({ value: g, label: t(`genders.${g}`) }))}
          />
          <Picker
            render={(id) => (
              <ProvincePicker
                id={id}
                value={draft.provinceCode}
                onChange={(v) => set('provinceCode', v)}
              />
            )}
          />
          <TextField
            label={t('wardDistrict')}
            value={draft.wardDistrictText}
            onChange={(v) => set('wardDistrictText', v)}
            maxLength={300}
          />
          <TextField
            label={t('location')}
            value={draft.locationText}
            onChange={(v) => set('locationText', v)}
            maxLength={500}
          />
          <Picker
            render={(id) => (
              <ChannelPicker
                id={id}
                label={t('sourceChannel')}
                value={draft.sourceChannelCode}
                onChange={(v) => set('sourceChannelCode', v)}
              />
            )}
          />
          {owner && (
            <OwnerPicker
              owner={owner}
              value={draft.ownerId}
              onChange={(id) => set('ownerId', id)}
              disabled={disabled}
              sleep={sleep}
            />
          )}
          <TextArea
            label={t('summary')}
            value={draft.summary}
            onChange={(v) => set('summary', v)}
            maxLength={5000}
          />
        </div>
      </section>

      <RepeatingGroup
        id="contacts"
        title={t('contacts')}
        items={draft.contacts}
        onChange={(v) => set('contacts', v)}
        create={() => ({
          type: 'phone' as const,
          value: '',
          isPrimary: draft.contacts.length === 0,
        })}
        itemLabel={(n) => t('contactN', { n })}
        disabled={disabled}
        renderItem={(c, update) => (
          <>
            <SelectField
              label={t('contactType')}
              field="type"
              value={c.type}
              onChange={(v) => v && update({ type: v })}
              options={(['phone', 'email'] as const).map((v) => ({
                value: v,
                label: t(`contactTypes.${v}`),
              }))}
            />
            <TextField
              label={t('contactValue')}
              testId="contact-value"
              field="value"
              type={c.type === 'email' ? 'email' : 'tel'}
              inputMode={c.type === 'email' ? 'email' : 'tel'}
              value={c.value}
              required
              maxLength={254}
              onChange={(v) => update({ value: v })}
            />
            <CheckboxField
              label={t('primary')}
              field="isPrimary"
              checked={Boolean(c.isPrimary)}
              onChange={(v) => update({ isPrimary: v })}
            />
          </>
        )}
      />

      <RepeatingGroup
        id="experience"
        title={t('experiences')}
        items={draft.experiences}
        onChange={(v) => set('experiences', v)}
        create={() => ({ company: '', title: null, isCurrent: false, bullets: [] })}
        itemLabel={(n) => t('experienceN', { n })}
        disabled={disabled}
        renderItem={(e, update) => (
          <>
            <TextField
              label={t('company')}
              testId="experience-company"
              field="company"
              value={e.company}
              required
              maxLength={200}
              onChange={(v) => update({ company: v })}
            />
            <TextField
              label={t('jobTitle')}
              field="title"
              value={e.title ?? ''}
              maxLength={200}
              onChange={(v) => update({ title: v })}
            />
            <TextField
              label={t('startMonth')}
              type="month"
              value={e.startMonth ?? ''}
              onChange={(v) => update({ startMonth: v || null })}
            />
            <TextField
              label={t('endMonth')}
              type="month"
              value={e.endMonth ?? ''}
              onChange={(v) => update({ endMonth: v || null })}
            />
            <CheckboxField
              label={t('isCurrent')}
              checked={Boolean(e.isCurrent)}
              onChange={(v) => update({ isCurrent: v })}
            />
            <TextArea
              label={t('bullets')}
              value={(e.bullets ?? []).join('\n')}
              rows={3}
              onChange={(v) => update({ bullets: v.split('\n') })}
            />
          </>
        )}
      />

      <RepeatingGroup
        id="education"
        title={t('educations')}
        items={draft.educations}
        onChange={(v) => set('educations', v)}
        create={() => ({ school: '', major: null })}
        itemLabel={(n) => t('educationN', { n })}
        disabled={disabled}
        renderItem={(e, update) => (
          <>
            <SelectField
              label={t('educationLevel')}
              value={e.level}
              noneLabel={e.level ? undefined : '—'}
              onChange={(v) => v && update({ level: v })}
              options={EDUCATION_LEVELS.map((l) => ({ value: l, label: t(`levels.${l}`) }))}
            />
            <TextField
              label={t('school')}
              testId="education-school"
              field="school"
              value={e.school ?? ''}
              maxLength={200}
              onChange={(v) => update({ school: v || null })}
            />
            <TextField
              label={t('major')}
              field="major"
              value={e.major ?? ''}
              maxLength={200}
              onChange={(v) => update({ major: v || null })}
            />
            <TextField
              label={t('startMonth')}
              type="month"
              value={e.startMonth ?? ''}
              onChange={(v) => update({ startMonth: v || null })}
            />
            <TextField
              label={t('endMonth')}
              type="month"
              value={e.endMonth ?? ''}
              onChange={(v) => update({ endMonth: v || null })}
            />
          </>
        )}
      />

      <RepeatingGroup
        id="skills"
        title={t('skills')}
        items={draft.skills}
        onChange={(v) => set('skills', v)}
        create={(): Skill => ({ rawText: '' })}
        itemLabel={(n) => t('skillN', { n })}
        disabled={disabled}
        renderItem={(s, update) => (
          <>
            <TextField
              label={t('skill')}
              testId="skill-text"
              field="rawText"
              value={s.rawText}
              required
              maxLength={200}
              onChange={(v) => update({ rawText: v })}
            />
            <SelectField
              label={t('skillCategory')}
              value={s.category}
              noneLabel={s.category ? undefined : '—'}
              onChange={(v) => v && update({ category: v })}
              options={SKILL_CATEGORIES.map((c) => ({ value: c, label: t(`categories.${c}`) }))}
            />
            <TextField
              label={t('skillLevel')}
              value={s.level ?? ''}
              maxLength={100}
              onChange={(v) => update({ level: v || null })}
            />
          </>
        )}
      />

      <RepeatingGroup
        id="items"
        title={t('items')}
        items={draft.items}
        onChange={(v) => set('items', v)}
        create={() => ({ kind: 'certificate' as const, name: '', issuer: null, year: null })}
        itemLabel={(n) => t('itemN', { n })}
        disabled={disabled}
        renderItem={(it, update) => (
          <>
            <SelectField
              label={t('itemKind')}
              field="kind"
              value={it.kind}
              onChange={(v) => v && update({ kind: v })}
              options={ITEM_KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
            />
            <TextField
              label={t('itemName')}
              testId="item-name"
              field="name"
              value={it.name}
              required
              maxLength={300}
              onChange={(v) => update({ name: v })}
            />
            <TextField
              label={t('issuer')}
              value={it.issuer ?? ''}
              maxLength={200}
              onChange={(v) => update({ issuer: v || null })}
            />
            <TextField
              label={t('year')}
              type="number"
              inputMode="numeric"
              value={it.year == null ? '' : String(it.year)}
              onChange={(v) => update({ year: v === '' ? null : Number(v) })}
            />
          </>
        )}
      />

      <section
        aria-labelledby="intro-title"
        className="profile-group"
        data-testid="section-self-introduction"
      >
        <h2 id="intro-title">{t('selfIntroduction')}</h2>
        <TextArea
          label={t('selfIntroduction')}
          testId="field-selfIntroduction"
          value={draft.selfIntroduction}
          maxLength={5000}
          rows={5}
          onChange={(v) => set('selfIntroduction', v)}
        />
      </section>

      {beforeApplications}

      <RepeatingGroup
        id="applications"
        title={t('applications')}
        items={draft.applications}
        onChange={(v) => set('applications', v)}
        maxItems={maxApplications}
        create={() => ({ positionId: null, appliedDate: todayInVietnam(), statusCode: 'NEW' })}
        itemLabel={(n) => t('applicationN', { n })}
        disabled={disabled}
        renderItem={(a, update) => (
          <>
            <Picker
              render={(id) => (
                <PositionPicker
                  id={id}
                  value={a.positionId ?? null}
                  onChange={(v) => update({ positionId: v })}
                />
              )}
            />
            <TextField
              label={t('appliedDate')}
              field="appliedDate"
              type="date"
              value={a.appliedDate ?? ''}
              onChange={(v) => update({ appliedDate: v })}
            />
            <Picker
              render={(id) => (
                <ChannelPicker
                  id={id}
                  value={a.channelCode ?? null}
                  onChange={(v) => update({ channelCode: v })}
                />
              )}
            />
            <Picker
              render={(id) => (
                <StatusPicker
                  id={id}
                  required
                  value={a.statusCode ?? null}
                  onChange={(v) => v && update({ statusCode: v })}
                />
              )}
            />
            {applicationExtra?.(a)}
          </>
        )}
      />
    </fieldset>
  );
}
