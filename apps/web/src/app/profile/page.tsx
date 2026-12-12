'use client';

import { useState, useEffect } from 'react';
import { profileApi as api } from '@/lib/profile-api';

const DIETARY_OPTIONS = [
  'None',
  'Vegetarian',
  'Vegan',
  'Pescatarian',
  'Gluten-Free',
  'Dairy-Free',
  'Keto',
  'Paleo',
  'Mediterranean',
  'Low-Carb',
  'Low-Fat',
];
const CUISINE_OPTIONS = [
  'Italian',
  'Mexican',
  'Chinese',
  'Japanese',
  'Indian',
  'Thai',
  'French',
  'American',
  'Mediterranean',
  'Korean',
  'Vietnamese',
  'Middle Eastern',
];

const CHIP_ON = 'bg-[var(--primary)] text-white border-[var(--primary)]';
const CHIP_OFF = 'border-[var(--border)] hover:bg-[var(--muted)]';

export default function ProfilePage() {
  const [dietaryRestrictions, setDietaryRestrictions] = useState<string[]>([]);
  const [allergies, setAllergies] = useState<string[]>([]);
  const [disliked, setDisliked] = useState<string[]>([]);
  const [cuisines, setCuisines] = useState<string[]>([]);
  const [calorieTarget, setCalorieTarget] = useState<number | ''>('');
  const [proteinPct, setProteinPct] = useState<number | ''>('');
  const [fatPct, setFatPct] = useState<number | ''>('');
  const [carbPct, setCarbPct] = useState<number | ''>('');
  const [mealsPerDay, setMealsPerDay] = useState(3);
  const [allergyInput, setAllergyInput] = useState('');
  const [dislikedInput, setDislikedInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const res = await api.getProfile();
      if (res.success && res.data) {
        const p = res.data as any;
        setDietaryRestrictions(p.dietaryRestrictions ?? []);
        setAllergies(p.allergies ?? []);
        setDisliked(p.dislikedIngredients ?? []);
        setCuisines(p.preferredCuisines ?? []);
        setCalorieTarget(p.dailyCalorieTarget ?? '');
        setProteinPct(p.proteinPct ?? '');
        setFatPct(p.fatPct ?? '');
        setCarbPct(p.carbPct ?? '');
        setMealsPerDay(p.mealsPerDay ?? 3);
      }
    }
    load();
  }, []);

  const toggleDietary = (opt: string) => {
    setDietaryRestrictions((prev) =>
      prev.includes(opt) ? prev.filter((d) => d !== opt) : [...prev, opt],
    );
  };

  const toggleCuisine = (c: string) => {
    setCuisines((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    const res = await api.updateProfile({
      dietaryRestrictions: dietaryRestrictions,
      allergies,
      dislikedIngredients: disliked,
      preferredCuisines: cuisines,
      dailyCalorieTarget: calorieTarget || null,
      proteinPct: proteinPct || null,
      fatPct: fatPct || null,
      carbPct: carbPct || null,
      mealsPerDay: mealsPerDay,
    });
    setSaving(false);
    if (res.success) setSuccessMsg('Profile saved');
    else setError(res.error ?? 'Failed to save');
  };

  return (
    /* The shell — sidebar, skip link, `<main id="main-content">` — comes from
       `app/profile/layout.tsx`; this page only lays out its own column. */
    <div className="max-w-2xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-6">Profile</h1>

      <section className="space-y-6">
        {/* Dietary Restrictions — a group of toggles, so a fieldset/legend pair
            names it for screen readers (a <label> cannot label a row of buttons). */}
        <fieldset>
          <legend className="block text-sm font-semibold mb-2">Dietary Restrictions</legend>
          <div className="flex flex-wrap gap-2">
            {DIETARY_OPTIONS.map((opt) => {
              const on = dietaryRestrictions.includes(opt);
              return (
                <button
                  key={opt}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleDietary(opt)}
                  className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${
                    on ? CHIP_ON : CHIP_OFF
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Preferred Cuisines */}
        <fieldset>
          <legend className="block text-sm font-semibold mb-2">Preferred Cuisines</legend>
          <div className="flex flex-wrap gap-2">
            {CUISINE_OPTIONS.map((c) => {
              const on = cuisines.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleCuisine(c)}
                  className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${
                    on ? CHIP_ON : CHIP_OFF
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Allergies */}
        <div>
          <h2 id="allergies-label" className="text-sm font-semibold mb-2">
            Allergies
          </h2>
          <ul aria-labelledby="allergies-label" className="flex flex-wrap gap-2 mb-2">
            {allergies.map((a, i) => (
              <li
                key={`${a}-${i}`}
                className="px-2 py-1 bg-red-50 text-red-700 rounded text-xs flex items-center gap-1"
              >
                {a}
                <button
                  type="button"
                  onClick={() => setAllergies((prev) => prev.filter((_, j) => j !== i))}
                  className="w-5 h-5 rounded leading-none hover:font-bold"
                  aria-label={`Remove allergy ${a}`}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (allergyInput.trim()) {
                setAllergies((prev) => [...prev, allergyInput.trim()]);
                setAllergyInput('');
              }
            }}
            className="flex gap-2"
          >
            <label htmlFor="allergy-input" className="sr-only">
              Add an allergy
            </label>
            <input
              id="allergy-input"
              type="text"
              value={allergyInput}
              onChange={(e) => setAllergyInput(e.target.value)}
              placeholder="e.g., peanuts, shellfish"
              className="flex-1 px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
            />
            <button
              type="submit"
              className="px-3 py-2 bg-[var(--muted)] rounded-lg text-sm hover:bg-gray-200"
            >
              Add
            </button>
          </form>
        </div>

        {/* Disliked Ingredients */}
        <div>
          <h2 id="disliked-label" className="text-sm font-semibold mb-2">
            Disliked Ingredients
          </h2>
          <ul aria-labelledby="disliked-label" className="flex flex-wrap gap-2 mb-2">
            {disliked.map((d, i) => (
              <li
                key={`${d}-${i}`}
                className="px-2 py-1 bg-yellow-50 text-yellow-700 rounded text-xs flex items-center gap-1"
              >
                {d}
                <button
                  type="button"
                  onClick={() => setDisliked((prev) => prev.filter((_, j) => j !== i))}
                  className="w-5 h-5 rounded leading-none hover:font-bold"
                  aria-label={`Remove disliked ingredient ${d}`}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (dislikedInput.trim()) {
                setDisliked((prev) => [...prev, dislikedInput.trim()]);
                setDislikedInput('');
              }
            }}
            className="flex gap-2"
          >
            <label htmlFor="disliked-input" className="sr-only">
              Add a disliked ingredient
            </label>
            <input
              id="disliked-input"
              type="text"
              value={dislikedInput}
              onChange={(e) => setDislikedInput(e.target.value)}
              placeholder="e.g., cilantro, mushrooms"
              className="flex-1 px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
            />
            <button
              type="submit"
              className="px-3 py-2 bg-[var(--muted)] rounded-lg text-sm hover:bg-gray-200"
            >
              Add
            </button>
          </form>
        </div>

        {/* Targets */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="calorie-target" className="block text-sm font-semibold mb-1">
              Daily Calorie Target
            </label>
            <input
              id="calorie-target"
              type="number"
              value={calorieTarget}
              onChange={(e) => setCalorieTarget(e.target.value ? Number(e.target.value) : '')}
              placeholder="e.g., 2000"
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="meals-per-day" className="block text-sm font-semibold mb-1">
              Meals Per Day
            </label>
            <select
              id="meals-per-day"
              value={mealsPerDay}
              onChange={(e) => setMealsPerDay(Number(e.target.value))}
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Macro Split */}
        <fieldset>
          <legend className="block text-sm font-semibold mb-2">Macro Split (%)</legend>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label htmlFor="protein-pct" className="text-xs text-[var(--muted-foreground)]">
                Protein
              </label>
              <input
                id="protein-pct"
                type="number"
                value={proteinPct}
                onChange={(e) => setProteinPct(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              />
            </div>
            <div>
              <label htmlFor="fat-pct" className="text-xs text-[var(--muted-foreground)]">
                Fat
              </label>
              <input
                id="fat-pct"
                type="number"
                value={fatPct}
                onChange={(e) => setFatPct(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              />
            </div>
            <div>
              <label htmlFor="carb-pct" className="text-xs text-[var(--muted-foreground)]">
                Carbs
              </label>
              <input
                id="carb-pct"
                type="number"
                value={carbPct}
                onChange={(e) => setCarbPct(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              />
            </div>
          </div>
        </fieldset>

        {/* Status messages are announced, not just painted. */}
        <div aria-live="polite" aria-atomic="true">
          {successMsg && (
            <div className="text-sm p-3 rounded bg-green-50 text-green-700">{successMsg}</div>
          )}
          {error && (
            <div role="alert" className="text-sm p-3 rounded bg-red-50 text-red-700">
              {error}
            </div>
          )}
        </div>

        <button
          onClick={handleSave}
          disabled={saving}
          className="px-6 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)] disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Profile'}
        </button>
      </section>
    </div>
  );
}
