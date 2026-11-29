output "schedule_name" {
  description = "EventBridge Scheduler schedule name."
  value       = aws_scheduler_schedule.weekly_digest.name
}

output "forward_rule_arn" {
  description = "ARN of the rule that forwards the schedule's event to the API destination."
  value       = aws_cloudwatch_event_rule.forward.arn
}

output "api_destination_arn" {
  description = "API Destination ARN (the dashboard's digest endpoint)."
  value       = aws_cloudwatch_event_api_destination.digest.arn
}

output "digest_url" {
  description = "Configured digest endpoint URL."
  value       = var.digest_url
}

output "schedule" {
  description = "Cron expression and time zone in use."
  value       = "${var.schedule_expression} ${var.schedule_timezone}"
}
