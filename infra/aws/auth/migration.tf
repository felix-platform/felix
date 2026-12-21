module "migration" {
  source = "../modules/ecs-task"
  count  = var.stage == "migration" ? 1 : 0

  deployment     = var.deployment
  backend_digest = var.backend_digest
  workload       = "migrate"
  command        = ["npm", "run", "db:provision"]
}

output "task_definition" {
  value = one(module.migration[*].arn)
}
