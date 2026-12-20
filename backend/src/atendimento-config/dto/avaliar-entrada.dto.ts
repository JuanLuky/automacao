import { IsOptional, IsString } from 'class-validator';

// Enviado pelo n8n depois do debounce, quando chega mensagem de um telefone
// sem atendimento aberto.
export class AvaliarEntradaDto {
  @IsOptional()
  @IsString()
  texto?: string;

  @IsOptional()
  @IsString()
  nome?: string;
}
