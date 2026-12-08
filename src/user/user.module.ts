import { Module } from '@nestjs/common';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { AdminUserController } from './admin-user.controller';
import { UserController } from './user.controller';
import { UserRepository } from './user.repository';
import { UserService } from './user.service';

@Module({
  imports: [CloudinaryModule],
  controllers: [AdminUserController, UserController],
  providers: [UserRepository, UserService],
})
export class UserModule {}
