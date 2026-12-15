# Provider Portfolio

## Requirements

- MongoDB must be a **replica set** (or a sharded cluster). The module checks
  `hello` on startup and **fails the whole application start** otherwise.
  There is no non-transactional fallback. Verify every environment
  (`db.hello()` must show `setName`) before deploying.

## Known limitation: orphaned images (upload window)

`CloudinaryService.uploadImage` generates the `public_id` internally, so a
cleanup job cannot be registered *before* the upload. The flow is:

1. Upload to Cloudinary.
2. Register `upload_pending` cleanup jobs (delayed by 15 minutes).
3. Start the MongoDB transaction. On commit the jobs are removed atomically
   with the pinned photos.

If the process **crashes between step 1 and step 2** (a window of a few
milliseconds), the uploaded image has no cleanup job and stays orphaned in
Cloudinary. This is NOT covered by any guarantee.

Mitigations in place:

- If registering the jobs fails (without a crash), the images are deleted
  immediately; the transaction is not started; any image that still cannot be
  deleted is logged as `ORPHANED_CLOUDINARY_IMAGES (manual cleanup required)`.
- If the transaction fails, images are deleted immediately; if that fails the
  `upload_pending` job remains and the worker removes the image later.

## Cleanup worker

- `setInterval` every 30 s, 10 jobs per cycle, no overlapping cycles.
- It does **not** run while the application is stopped. Jobs stay in MongoDB
  and are picked up after the next start (at-least-once after recovery, not
  on-time execution).
- Atomic claim, 5-minute lease (renewed every 2 minutes), `claimToken` fencing,
  60 s Cloudinary timeout, max 8 attempts, exponential backoff from 1 minute up
  to 1 hour with +/-20% jitter, then `FAILED`.
- Review failed jobs: `GET /provider-portfolios/admin/cleanup-jobs?status=Failed`.
  Retry one: `POST /provider-portfolios/admin/cleanup-jobs/:id/retry`.