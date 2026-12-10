# Bitácora

Una entrada por pedido, 1 a 3 líneas: fecha · qué se pidió y se hizo · dónde · pendiente · id.

2026-12-07 · Modo A/B simple como pantalla de inicio (Nuevo entrenamiento → A o B, paso a paso, alternativa, más tarde, saltear, registro de eventos) para el plan de gym v2 · src/gym/, components/GymPage.tsx · Max lo prueba en el gym y reporta · id:bb29bc97
2026-12-07 · Historial en lugar de las pestañas de ciclos/programa/libre (quedan en «Archivo»), borrar entrenamiento con deshacer, peso y reps escribibles a mano, barra «Deshacer» para toda decisión, salteados y hechos se pueden revertir · components/HistoryPage.tsx, GymPage.tsx, gym/gymSession.ts · id:bb29bc97
2026-12-07 · Vista previa del peso de hoy en las listas Después/Salteados de la sesión; Historial → «Por ejercicio»: progresión semana a semana de cada ejercicio · GymPage.tsx, ProgressView.tsx, gym/gymProgress.ts · pendiente: probarlo en el gym · id:bb29bc97
2026-12-07 · Feedback del primer A: «Otro ejercicio» libre (mueve las series si se anotaron en el equivocado), amarillo bajo la meta, mapa de la sesión, pantalla encendida; plan: laterales de a 2 kg, búlgara arriba (Copenhague pasa a 3), dominadas A 90" y en el rack, aductores en el calentamiento · GymPage, gymSession, gymPlan · id:bb29bc97
2026-12-09 · Feedback del primer B: rosa para «hecho, debajo de la meta» (no el amarillo de pendiente), notas por sesión/ejercicio/serie, resumen en el orden real, «Otro ejercicio» sugiere las opciones del ejercicio, fallo grande baja el peso (Epley), avisos del rack y del banco · gym/gymSession.ts, GymPage.tsx · id:bb29bc97
2026-12-10 · «Otro ejercicio» con lista corta de parecidos por ejercicio (`similar` en gymPlan) y el resto detrás de «Otro distinto…»; candado en entrenamientos de otros días (como NutriApp, tecla E); pitido al terminar el descanso; alternativa B1 = puente de glúteos con barra · gymPlan.ts, GymPage.tsx · id:bb29bc97
