variable "github_environment" {
  type = string
}

variable "read_staging_images" {
  type = bool
}

variable "name" {
  type = string
}

variable "environment" {
  type = string
}

variable "repository" {
  type = string
}

variable "bucket" {
  type = string
}

variable "account" {
  type = string
}

variable "staging_account" {
  type = string
}

variable "region" {
  type = string
}

variable "execution_roles" {
  type = list(string)
}

variable "tags" {
  type = map(string)
}
