output "mount" {
  value = {
    file_system_id  = aws_efs_file_system.output.id
    access_point_id = aws_efs_access_point.output.id
    task_role_arn   = aws_iam_role.worker.arn
  }
}
