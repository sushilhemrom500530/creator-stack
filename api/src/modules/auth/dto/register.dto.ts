import { IsEmail, IsNotEmpty, IsString, MaxLength, MinLength, Matches } from 'class-validator';

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80, { message: 'Name can be at most 80 characters long' })
  // The name is placed in emails to an address nobody has confirmed yet: it must not carry a message or a link.
  @Matches(/^(?!.*(?:https?:|www\.|:\/\/))[^<>\r\n]+$/i, { message: 'Name cannot contain links or < >' })
  name: string;

  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(72, { message: 'Password can be at most 72 characters long' })
  password: string;


  @IsString()
  @MinLength(2, { message: 'Country code must be at least 2 characters long' })
  @MaxLength(60)
  country: string;


}
