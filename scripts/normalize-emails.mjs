// Normalizes buyer_email to lowercase in Firestore collections:
// payments, activation_tokens, users
// Run: node scripts/normalize-emails.mjs

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// Load service account from env or file
const projectId = process.env.FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

if (!projectId || !clientEmail || !privateKey) {
  console.error('Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY');
  process.exit(1);
}

initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
const db = getFirestore();

async function normalizeCollection(collectionName, emailField) {
  const snap = await db.collection(collectionName).get();
  let updated = 0;
  const batch = db.batch();
  let batchCount = 0;

  for (const doc of snap.docs) {
    const data = doc.data();
    const email = data[emailField];
    if (!email || typeof email !== 'string') continue;
    const lower = email.toLowerCase();
    if (lower !== email) {
      batch.update(doc.ref, { [emailField]: lower });
      batchCount++;
      updated++;
      console.log(`  ${collectionName}/${doc.id}: "${email}" → "${lower}"`);
      if (batchCount >= 400) {
        await batch.commit();
        batchCount = 0;
        console.log('  batch committed');
      }
    }
  }

  if (batchCount > 0) await batch.commit();
  console.log(`${collectionName}: ${updated} updated, ${snap.size - updated} already lowercase`);
}

(async () => {
  console.log('Normalizing emails...\n');
  await normalizeCollection('payments', 'buyer_email');
  await normalizeCollection('activation_tokens', 'email');
  await normalizeCollection('users', 'email');
  console.log('\nDone.');
  process.exit(0);
})();
