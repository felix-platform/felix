# Preserve the services already tracked by apps.tfstate.
moved {
  from = azurerm_container_app.api
  to   = module.apps.azurerm_container_app.api
}

moved {
  from = azurerm_container_app.worker
  to   = module.apps.azurerm_container_app.worker
}
