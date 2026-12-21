# Keep the addresses from the original cloud root when upgrading an existing foundation.
moved {
  from = module.network
  to   = module.foundation.module.network
}

moved {
  from = module.ingress
  to   = module.foundation.module.ingress
}

moved {
  from = module.postgresql
  to   = module.foundation.module.postgresql
}

moved {
  from = module.container_registry
  to   = module.foundation.module.container_registry
}

moved {
  from = module.secrets
  to   = module.foundation.module.secrets
}

moved {
  from = module.storage
  to   = module.foundation.module.storage
}

moved {
  from = module.ecs
  to   = module.foundation.module.ecs
}

moved {
  from = module.github_actions
  to   = module.foundation.module.github_actions
}
