# Preserve the services already tracked by apps.tfstate.
moved {
  from = module.task
  to   = module.apps.module.task
}

moved {
  from = aws_ecs_service.app
  to   = module.apps.aws_ecs_service.app
}
