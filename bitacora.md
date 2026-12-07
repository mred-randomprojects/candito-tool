# Bitácora

Una entrada por pedido, 1 a 3 líneas: fecha · qué se pidió y se hizo · dónde · pendiente · id.

2026-12-07 · Modo A/B simple como pantalla de inicio (Nuevo entrenamiento → A o B, paso a paso, alternativa, más tarde, saltear, registro de eventos) para el plan de gym v2 · src/gym/, components/GymPage.tsx · Max lo prueba en el gym y reporta · id:bb29bc97
2026-12-07 · Historial en lugar de las pestañas de ciclos/programa/libre (quedan en «Archivo»), borrar entrenamiento con deshacer, peso y reps escribibles a mano, barra «Deshacer» para toda decisión, salteados y hechos se pueden revertir · components/HistoryPage.tsx, GymPage.tsx, gym/gymSession.ts · id:bb29bc97
2026-12-07 · Vista previa del peso de hoy en las listas Después/Salteados de la sesión; Historial → «Por ejercicio»: progresión semana a semana de cada ejercicio · GymPage.tsx, ProgressView.tsx, gym/gymProgress.ts · pendiente: probarlo en el gym · id:bb29bc97
