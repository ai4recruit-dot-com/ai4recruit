// What the signed-in account's plan includes.
//
// Used to decide what the interface offers, never what it permits - every one
// of these features is refused server-side as well, and that refusal is the one
// that counts. Showing a spreadsheet upload to an account that cannot use it
// and letting it fail on submit is a worse way to learn the same thing.
//
// Fetched once and shared: the plan does not change while a page is open, and
// three panels asking for it separately would be three requests for one answer.

import { useEffect, useState } from 'react';
import { billingAPI } from '../api.js';

let cache = null;
let inflight = null;
const listeners = new Set();

function load() {
  if (cache) return Promise.resolve(cache);
  if (!inflight) {
    inflight = billingAPI.getPlan()
      .then((data) => {
        cache = {
          plan: data?.plan || 'free',
          planName: data?.planName || 'Starter',
          features: Array.isArray(data?.features) ? data.features : [],
          // Where the account sits in its free trial, if it has one.
          trial: data?.trial || null,
        };
        listeners.forEach(fn => fn(cache));
        return cache;
      })
      .catch(() => {
        // A plan we could not read must not hide the controls - the server
        // will say no if it means no, and a network blip should not look like
        // a downgrade.
        cache = { plan: null, planName: null, features: null, trial: null };
        listeners.forEach(fn => fn(cache));
        return cache;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

/** Drops the cached plan, so the next read reflects a just-completed upgrade. */
export function refreshPlanFeatures() {
  cache = null;
  return load();
}

/**
 * `has(feature)` is true when the plan includes it, and true as well when the
 * plan could not be read - see the catch above.
 */
export function usePlanFeatures() {
  const [state, setState] = useState(cache);

  useEffect(() => {
    let alive = true;
    const onChange = (next) => { if (alive) setState(next); };
    listeners.add(onChange);
    load().then(onChange);
    return () => { alive = false; listeners.delete(onChange); };
  }, []);

  const features = state?.features;

  return {
    trial: state?.trial || null,
    plan: state?.plan || null,
    planName: state?.planName || null,
    loading: state === null,
    has: (feature) => !features || features.includes(feature),
    // Distinguishes "definitely not included" from "not known yet", for the
    // places that want to show an upgrade card rather than just hide a button.
    lacks: (feature) => Array.isArray(features) && !features.includes(feature),
  };
}

/**
 * The trial state on its own, for the banner.
 *
 * Null while the plan is still loading and for any account this does not
 * concern, so the banner renders nothing rather than flashing a wrong number
 * on the way in.
 */
export function useTrial() {
  const { trial } = usePlanFeatures();
  return trial;
}

/* ── The catalogue, for saying what a feature is and who has it ───────── */

let catalogue = null;
let catalogueInflight = null;
const catalogueListeners = new Set();

function loadCatalogue() {
  if (catalogue) return Promise.resolve(catalogue);
  if (!catalogueInflight) {
    catalogueInflight = billingAPI.getPlans()
      .then((data) => {
        catalogue = {
          plans: Array.isArray(data?.plans) ? data.plans : [],
          labels: data?.featureLabels || {},
        };
        catalogueListeners.forEach(fn => fn(catalogue));
        return catalogue;
      })
      .catch(() => {
        catalogue = { plans: [], labels: {} };
        catalogueListeners.forEach(fn => fn(catalogue));
        return catalogue;
      })
      .finally(() => { catalogueInflight = null; });
  }
  return catalogueInflight;
}

/**
 * Which plans include a feature, and what it is called — read from the API
 * rather than written out here.
 *
 * Every upgrade prompt in the app used to name its plans in its own words:
 * "Spreadsheet invitations are on Growth and Enterprise". Move that feature to
 * a different plan and the gate follows the catalogue while the prompt keeps
 * telling people to buy the wrong thing — the failure is silent, and it is the
 * customer who finds it.
 *
 * Returns `{ label, planNames, sentence }`. `sentence` is the whole "X is on Y
 * and Z" line, so a component renders it rather than assembling one.
 */
export function useFeatureAvailability(feature) {
  const [state, setState] = useState(catalogue);

  useEffect(() => {
    let alive = true;
    const onChange = (next) => { if (alive) setState(next); };
    catalogueListeners.add(onChange);
    loadCatalogue().then(onChange);
    return () => { alive = false; catalogueListeners.delete(onChange); };
  }, []);

  const label = state?.labels?.[feature] || 'This feature';
  const planNames = (state?.plans || [])
    .filter(p => Array.isArray(p.features) && p.features.includes(feature))
    .map(p => p.name);

  const joined = planNames.length <= 1
    ? planNames[0] || ''
    : `${planNames.slice(0, -1).join(', ')} and ${planNames.at(-1)}`;

  return {
    label,
    planNames,
    // Empty while the catalogue is still loading, so a prompt can hold off
    // rather than flashing a wrong plan name on the way in.
    sentence: joined ? `${label} is available on ${joined}.` : '',
    loading: state === null,
  };
}
