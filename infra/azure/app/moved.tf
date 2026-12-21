# Preserve the existing migration and apps states when adopting this entry point.
moved {
  from = azurerm_container_app_job.migration
  to   = module.migration[0].azurerm_container_app_job.migration
}

moved {
  from = azurerm_container_app.api
  to   = module.apps[0].azurerm_container_app.api
}

moved {
  from = azurerm_container_app.worker
  to   = module.apps[0].azurerm_container_app.worker
}
