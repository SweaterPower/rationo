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
    <div className="max-w-2xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-6">Profile</h1>

      <section className="space-y-6">
        {/* Dietary Restrictions */}
        <div>
          <label className="block text-sm font-semibold mb-2">Dietary Restrictions</label>
          <div className="flex flex-wrap gap-2">
            {DIETARY_OPTIONS.map((opt) => (
              <button
                key={opt}
                onClick={() => toggleDietary(opt)}
                className={`px-3 py-1 rounded-full text-xs border transition-colors ${
                  dietaryRestrictions.includes(opt)
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'border-[var(--border)] hover:bg-[var(--muted)]'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        {/* Preferred Cuisines */}
        <div>
          <label className="block text-sm font-semibold mb-2">Preferred Cuisines</label>
          <div className="flex flex-wrap gap-2">
            {CUISINE_OPTIONS.map((c) => (
              <button
                key={c}
                onClick={() => toggleCuisine(c)}
                className={`px-3 py-1 rounded-full text-xs border transition-colors ${
                  cuisines.includes(c)
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'border-[var(--border)] hover:bg-[var(--muted)]'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Allergies */}
        <div>
          <label className="block text-sm font-semibold mb-2">Allergies</label>
          <div className="flex flex-wrap gap-2 mb-2">
            {allergies.map((a, i) => (
              <span
                key={i}
                className="px-2 py-1 bg-red-50 text-red-700 rounded text-xs flex items-center gap-1"
              >
                {a}
                <button
                  onClick={() => setAllergies((prev) => prev.filter((_, j) => j !== i))}
                  className="hover:font-bold"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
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
            <input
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
          <label className="block text-sm font-semibold mb-2">Disliked Ingredients</label>
          <div className="flex flex-wrap gap-2 mb-2">
            {disliked.map((d, i) => (
              <span
                key={i}
                className="px-2 py-1 bg-yellow-50 text-yellow-700 rounded text-xs flex items-center gap-1"
              >
                {d}
                <button
                  onClick={() => setDisliked((prev) => prev.filter((_, j) => j !== i))}
                  className="hover:font-bold"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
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
            <input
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
            <label className="block text-sm font-semibold mb-1">Daily Calorie Target</label>
            <input
              type="number"
              value={calorieTarget}
              onChange={(e) => setCalorieTarget(e.target.value ? Number(e.target.value) : '')}
              placeholder="e.g., 2000"
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">Meals Per Day</label>
            <select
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
        <div>
          <label className="block text-sm font-semibold mb-2">Macro Split (%)</label>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="text-xs text-[var(--muted-foreground)]">Protein</label>
              <input
                type="number"
                value={proteinPct}
                onChange={(e) => setProteinPct(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="text-xs text-[var(--muted-foreground)]">Fat</label>
              <input
                type="number"
                value={fatPct}
                onChange={(e) => setFatPct(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="text-xs text-[var(--muted-foreground)]">Carbs</label>
              <input
                type="number"
                value={carbPct}
                onChange={(e) => setCarbPct(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              />
            </div>
          </div>
        </div>

        {successMsg && (
          <div className="text-sm p-3 rounded bg-green-50 text-green-700">{successMsg}</div>
        )}
        {error && <div className="text-sm p-3 rounded bg-red-50 text-red-700">{error}</div>}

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
