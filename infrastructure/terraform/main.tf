locals {
  connection_name  = "${var.name_prefix}-connection"
  destination_name = "${var.name_prefix}-destination"
  events_role      = "${var.name_prefix}-events-role"
}

# ---------------------------------------------------------------------------
# EventBridge connection — attaches Authorization: Bearer <CRON_SECRET>
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_event_connection" "digest" {
  name               = local.connection_name
  description        = "Auth for Abia weekly digest Amplify cron endpoint"
  authorization_type = "API_KEY"

  auth_parameters {
    api_key {
      key   = "Authorization"
      value = "Bearer ${var.cron_secret}"
    }
  }
}

# ---------------------------------------------------------------------------
# API Destination — HTTP target pointing at Amplify
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_event_api_destination" "digest" {
  name                             = local.destination_name
  description                      = "POST Abia Amplify /api/cron/weekly-digest"
  invocation_endpoint              = var.digest_url
  http_method                      = "POST"
  invocation_rate_limit_per_second = 1
  connection_arn                   = aws_cloudwatch_event_connection.digest.arn
}

# ---------------------------------------------------------------------------
# IAM role — the forwarding rule may invoke the API Destination
# (EventBridge Scheduler cannot target API Destinations directly.)
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "events_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "events" {
  name               = local.events_role
  assume_role_policy = data.aws_iam_policy_document.events_assume.json
}

data "aws_iam_policy_document" "events_invoke" {
  statement {
    sid    = "InvokeApiDestination"
    effect = "Allow"
    actions = [
      "events:InvokeApiDestination",
    ]
    resources = [
      aws_cloudwatch_event_api_destination.digest.arn,
    ]
  }
}

resource "aws_iam_role_policy" "events_invoke" {
  name   = "${var.name_prefix}-invoke"
  role   = aws_iam_role.events.id
  policy = data.aws_iam_policy_document.events_invoke.json
}

# ---------------------------------------------------------------------------
# Schedule: EventBridge Scheduler, Monday 06:00 Africa/Lagos.
#
# Scheduler cannot call an API destination itself, so it puts one event
# (source "abia.digest", detail-type "Weekly digest") on the default event bus,
# and the rule below forwards that event to the API destination. This replaced
# the legacy scheduled rule "abia-weekly-digest-friday" on 29 Nov 2026; the
# live resources were created in the console with these same names (see
# imports.tf).
# ---------------------------------------------------------------------------

data "aws_caller_identity" "current" {}

locals {
  default_bus_arn = "arn:aws:events:${var.aws_region}:${data.aws_caller_identity.current.account_id}:event-bus/default"
  event_source    = "abia.digest"
  event_type      = "Weekly digest"
}

resource "aws_cloudwatch_event_rule" "forward" {
  name           = "${var.name_prefix}-forward"
  description    = "Forwards the Monday Scheduler event (source abia.digest) to the dashboard weekly digest endpoint"
  event_bus_name = "default"
  event_pattern = jsonencode({
    source        = [local.event_source]
    "detail-type" = [local.event_type]
  })
  state = var.enabled ? "ENABLED" : "DISABLED"
}

resource "aws_cloudwatch_event_target" "digest" {
  rule     = aws_cloudwatch_event_rule.forward.name
  arn      = aws_cloudwatch_event_api_destination.digest.arn
  role_arn = aws_iam_role.events.arn

  # Empty JSON body: the route accepts POST with no body.
  input = jsonencode({})

  retry_policy {
    maximum_event_age_in_seconds = 3600
    maximum_retry_attempts       = var.max_retry_attempts
  }
}

data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name               = "${var.name_prefix}-scheduler-role"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

data "aws_iam_policy_document" "scheduler_put_events" {
  statement {
    sid       = "PutDigestEvent"
    effect    = "Allow"
    actions   = ["events:PutEvents"]
    resources = [local.default_bus_arn]
  }
}

resource "aws_iam_role_policy" "scheduler_put_events" {
  name   = "${var.name_prefix}-put-events"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler_put_events.json
}

resource "aws_scheduler_schedule" "weekly_digest" {
  name        = "${var.name_prefix}-monday"
  group_name  = "default"
  description = "Sends the Abia Scorecard Digest every Monday at 06:00 Africa/Lagos (puts an abia.digest event on the default bus; rule abia-weekly-digest-forward calls the dashboard)"
  state       = var.enabled ? "ENABLED" : "DISABLED"

  schedule_expression          = var.schedule_expression
  schedule_expression_timezone = var.schedule_timezone

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = local.default_bus_arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({})

    eventbridge_parameters {
      detail_type = local.event_type
      source      = local.event_source
    }
  }
}
