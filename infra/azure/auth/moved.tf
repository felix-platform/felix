# Preserve the existing migration and apps states when adopting this entry point.
moved {
  from = module.migration
  to   = module.migration[0]
}

moved {
  from = module.apps
  to   = module.apps[0]
}
