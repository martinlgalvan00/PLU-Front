import { describe, expect, it } from 'vitest'
import {
  ATHLETE_SNAPSHOT_SECRET_FIELDS,
  stripAthleteSnapshotSecrets,
} from '../server/modules/athletes/athleteSnapshotSecrets.js'

describe('stripAthleteSnapshotSecrets', () => {
  it('saca hashes y OTP y deja la credencial del dueño', () => {
    const athlete = {
      id: 'ath-1',
      full_name: 'Ana Pérez',
      credential_token: 'tok-live',
      live_sync_key: 'sync-live',
      password_hash: 'hash',
      email_otp_hash: 'otp',
      email_otp_expires_at: '2026-12-18T12:00:00Z',
      email_otp_attempts: 2,
    }

    expect(stripAthleteSnapshotSecrets(athlete)).toBe(athlete)
    expect(athlete.credential_token).toBe('tok-live')
    expect(athlete.live_sync_key).toBe('sync-live')
    for (const field of ATHLETE_SNAPSHOT_SECRET_FIELDS) {
      expect(athlete[field]).toBeUndefined()
    }
  })
})
