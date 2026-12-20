CREATE TABLE `task_importance` (
	`task_id` text PRIMARY KEY NOT NULL,
	`basis` text NOT NULL,
	`score` real NOT NULL,
	`scored_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
