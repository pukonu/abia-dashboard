# Weekly digest scheduler (Amplify + EventBridge)

This Terraform stack sends the weekly digest every **Monday at 06:00
Africa/Lagos** by POSTing the dashboard's `/api/cron/weekly-digest`.

AWS now calls EventBridge scheduled rules "legacy" and recommends EventBridge
**Scheduler**. Scheduler cannot call an API Destination itself, so the stack
uses AWS's documented pattern: the Scheduler schedule puts one event (source
`abia.digest`, detail-type `Weekly digest`) on the default event bus, and a
rule on that bus forwards it to the API Destination.

> The legacy rule `abia-weekly-digest-friday` was deleted on 29 Nov 2026. The
> schedule, the forwarding rule and the scheduler role were created in the AWS
> console with the names below; `imports.tf` adopts them on the next plan (see
> the note there about the forwarding rule's target id).

## What it creates

| Resource | Purpose |
|----------|---------|
| EventBridge Connection | Sends `Authorization: Bearer <CRON_SECRET>` |
| API Destination | HTTP target → Amplify `/api/cron/weekly-digest` |
| IAM role `…-events-role` | Lets the forwarding rule invoke the API Destination |
| Rule `…-forward` + target | Matches `abia.digest` events on the default bus and calls the API Destination (empty body, 1 h / 2 retries) |
| IAM role `…-scheduler-role` | Lets the schedule put events on the default bus |
| Scheduler schedule `…-monday` | `cron(0 6 ? * MON *)` in `Africa/Lagos` |

## Apply

```bash
cd webapp/infrastructure/terraform
cp terraform.tfvars.example terraform.tfvars
# edit digest_url + cron_secret
terraform init
terraform plan
terraform apply
```

If a previous apply partially created Scheduler resources, run `terraform apply`
again after pulling this fix — Terraform will replace the broken Scheduler pieces
with the EventBridge rule.

Amplify env must include the same `CRON_SECRET`, plus the Amazon SES settings
(`SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY`, `SES_REGION`: Amplify rejects names starting
with `AWS`) and Supabase keys. This Terraform does not create the SES identity or the
sending IAM user; see "Email (Amazon SES)" in the web app `README.md`.

`terraform.tfvars` is gitignored (contains secrets). Commit `.tf` files and
`terraform.tfvars.example` only. After `terraform init`, commit `.terraform.lock.hcl`
so provider versions stay pinned for the team.

## Timezone

The schedule runs in `schedule_timezone` (default `Africa/Lagos`, which has no
daylight saving), so `cron(0 6 ? * MON *)` is Monday 06:00 Lagos time.

## Manual test

```bash
curl -X POST \
  -H "Authorization: Bearer $CRON_SECRET" \
  "https://YOUR-AMPLIFY-DOMAIN/api/cron/weekly-digest"
```

## Estimated cost

For **one invocation per week**:

| Service | Typical cost |
|---------|----------------|
| EventBridge Scheduler | 14 million runs a month free; this uses about 4 → **$0** |
| EventBridge API Destinations | Free tier (64K/month) → **~$0** |
| IAM | Free |
| Amplify request (digest run) | Small SSR/API compute once a week — usually **cents or less** |
| Amazon SES | Billed per email sent plus attachment data; see the SES pricing page for the current rate |

**Bottom line:** the AWS scheduling pieces alone are effectively **free** at this volume.
