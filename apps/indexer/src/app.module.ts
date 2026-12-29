import { Module } from "@nestjs/common";
import { AdminController } from "./http/admin.controller";
import { AdminGuard } from "./http/admin.guard";
import { EventsController } from "./http/events.controller";
import { GraphqlController } from "./http/graphql.controller";
import { HealthController } from "./http/health.controller";

@Module({
  controllers: [HealthController, EventsController, AdminController, GraphqlController],
  providers: [AdminGuard],
})
export class AppModule {}
