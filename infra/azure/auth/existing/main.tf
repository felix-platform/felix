terraform {
  required_version = ">= 1.11, < 2.0"
  required_providers {
    azapi = { source = "Azure/azapi", version = "~> 2.14.0" }
  }
}

variable "image" {
  type = string
  validation {
    condition     = can(regex("^ghcr[.]io/felix-platform/felix-auth@sha256:[0-9a-f]{64}$", var.image))
    error_message = "Pin the Felix Auth GHCR image by digest."
  }
}

variable "target" {
  type = object({
    application              = string
    environment              = string
    resource_group           = string
    registry                 = string
    origin                   = string
    other_environment_origin = optional(string)
    staging_resource_group   = optional(string)
  })
  validation {
    condition = (
      contains(["staging", "production"], var.target.environment) &&
      (var.target.environment != "production" || (var.target.staging_resource_group != null && var.target.other_environment_origin != null)) &&
      can(regex("^[a-z0-9]+[.]azurecr[.]io$", var.target.registry)) &&
      can(regex("^https://[a-z0-9.-]+$", var.target.origin)) &&
      (var.target.other_environment_origin == null || (
        can(regex("^https://[a-z0-9.-]+$", var.target.other_environment_origin)) &&
        var.target.other_environment_origin != var.target.origin
      ))
    )
    error_message = "Provide the environment, ACR host and HTTPS origin. Production also needs the staging group and origin."
  }
}

variable "smtp" {
  description = "Production mail settings. SMTP_PASSWORD remains a Container App secret reference."
  type = object({
    host = string
    port = optional(number, 465)
    user = string
    from = string
  })
  default = null
  validation {
    condition = var.smtp == null ? var.target.environment == "staging" : (
      var.target.environment == "production" && var.smtp.host != "" && var.smtp.user != "" &&
      can(regex("^[^ @]+@[^ @]+$", var.smtp.from)) &&
      var.smtp.port >= 1 && var.smtp.port <= 65535 && floor(var.smtp.port) == var.smtp.port
    )
    error_message = "Supply SMTP settings for production only."
  }
}

data "azapi_client_config" "current" {}

# Project only safe settings and reference names into Terraform. Never read the
# secret values or copy a complete resource response into the release state.
data "azapi_resource" "host" {
  type      = "Microsoft.App/containerApps@2025-01-01"
  name      = local.name
  parent_id = "/subscriptions/${data.azapi_client_config.current.subscription_id}/resourceGroups/${var.target.resource_group}"
  response_export_values = {
    fqdn       = "properties.configuration.ingress.fqdn"
    port       = "properties.configuration.ingress.targetPort"
    registries = "properties.configuration.registries[].server"
    secrets    = "properties.configuration.secrets[].name"
    containers = "properties.template.containers[].name"
    resources  = "properties.template.containers[0].resources.{cpu:cpu,memory:memory}"
    variables  = "properties.template.containers[0].env[].name"
    references = "properties.template.containers[0].env[?secretRef].{name:name,ref:secretRef}"
    settings   = "properties.template.containers[0].env[?name=='PGHOST' || name=='PGDATABASE' || name=='PGUSER' || name=='ORIGIN' || name=='DEPLOYMENT'].{name:name,value:value}"
    otp_mail   = "properties.template.containers[0].env[?name=='STAGING_OTP_FROM' || name=='STAGING_OTP_RECIPIENT'].{name:name,value:value}"
    overrides  = "properties.template.containers[0].[command,args,volumeMounts,probes] | [?@]"
  }
}

locals {
  name       = "${var.target.application}-${var.target.environment}"
  image      = replace(var.image, "ghcr.io/felix-platform/", "${var.target.registry}/")
  host       = data.azapi_resource.host.output
  settings   = { for item in local.host.settings : item.name => item.value }
  references = { for item in local.host.references : item.name => item.ref }
  # Preserve an existing single-recipient setup. Never read the connection string.
  otp_addresses = ["STAGING_OTP_FROM", "STAGING_OTP_RECIPIENT"]
  otp_secret    = "STAGING_OTP_AZURE_CONNECTION_STRING"
  otp_present   = length(setintersection(local.host.variables, concat(local.otp_addresses, [local.otp_secret]))) > 0
  otp_mail      = { for item in local.host.otp_mail : item.name => sensitive(item.value) }
  required = toset(concat(
    ["ADMIN_PASSWORD", "BETTER_AUTH_SECRET", "PGPASSWORD"],
    var.smtp == null ? [] : ["SMTP_PASSWORD"],
    local.otp_present ? [local.otp_secret] : []
  ))
  env = merge(
    local.settings,
    local.otp_mail,
    { NODE_ENV = "production" },
    var.target.other_environment_origin == null ? {} : { OTHER_ENVIRONMENT_ORIGIN = var.target.other_environment_origin },
    var.smtp == null ? {} : {
      SMTP_HOST = var.smtp.host
      SMTP_PORT = tostring(var.smtp.port)
      SMTP_USER = var.smtp.user
      SMTP_FROM = var.smtp.from
    }
  )
}

# A GET omits inline secret values. A read/merge/PUT would replay invalid
# secret definitions, so PATCH only the existing app's container template.
resource "azapi_resource_action" "release" {
  type        = data.azapi_resource.host.type
  resource_id = data.azapi_resource.host.id
  method      = "PATCH"
  when        = "apply"
  body = {
    properties = {
      template = {
        containers = [{
          name      = local.name
          image     = local.image
          resources = local.host.resources
          env = concat(
            [for name, value in local.env : { name = name, value = value }],
            [for name, ref in local.references : { name = name, secretRef = ref }]
          )
        }]
      }
    }
  }
  response_export_values = []
  lifecycle {
    prevent_destroy = true
    precondition {
      condition = !local.otp_present || (
        var.target.environment == "staging" &&
        alltrue([for key in local.otp_addresses : can(regex("^[^ @,;<>]+@[^ @,;<>]+$", local.otp_mail[key]))])
      )
      error_message = "Staging OTP requires one sender, one recipient and an Azure connection secret reference on staging only."
    }
    precondition {
      condition = (
        "https://${local.host.fqdn}" == var.target.origin && local.host.port == 8080 &&
        contains(local.host.registries, var.target.registry) &&
        length(local.host.containers) == 1 && local.host.containers[0] == local.name &&
        length(local.host.overrides) == 0
      )
      error_message = "Expected the original single-container Felix Auth host, registry and default entrypoint."
    }
    precondition {
      condition = (
        lookup(local.settings, "ORIGIN", "") == var.target.origin &&
        lookup(local.settings, "DEPLOYMENT", "") == var.target.environment &&
        alltrue([for key in ["PGHOST", "PGDATABASE", "PGUSER"] : try(length(local.settings[key]) > 0, false)]) &&
        length(setsubtract(local.required, keys(local.references))) == 0 &&
        length(setsubtract(keys(local.references), setunion(local.required, ["PG_CA_CERT"]))) == 0 &&
        length(setsubtract(values(local.references), local.host.secrets)) == 0 &&
        length(setsubtract(local.host.variables, concat(keys(local.env), keys(local.references)))) == 0
      )
      error_message = "The origin, PostgreSQL settings, secret references or environment do not match the existing-host contract."
    }
  }
}

output "release" {
  value = {
    origin         = var.target.origin
    image          = local.image
    source_image   = var.image
    resource_group = var.target.resource_group
    app_name       = local.name
    staging_group  = var.target.staging_resource_group
    staging_origin = var.target.environment == "production" ? var.target.other_environment_origin : null
  }
}
