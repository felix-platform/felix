# Preserve the existing migration and apps states when adopting this entry point.
moved {
  from = aws_ecs_task_definition.task
  to   = module.migration[0].aws_ecs_task_definition.task
}

moved {
  from = module.task
  to   = module.apps[0].module.task
}

moved {
  from = aws_ecs_service.app
  to   = module.apps[0].aws_ecs_service.app
}
