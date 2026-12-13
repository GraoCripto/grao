// Quando sai o próximo registro. O dia é dividido em janelas do tamanho do intervalo, contadas do
// relógio (com 60 min: 9:00, 10:00, 11:00…), e sai um registro por janela. Contar "X minutos depois do
// último" fazia o horário escorregar cerca de um minuto por registro.
export const horaDeRegistrar = (ultima, agora, cadaMin) => Math.floor(agora / (cadaMin * 60)) > Math.floor(ultima / (cadaMin * 60));
