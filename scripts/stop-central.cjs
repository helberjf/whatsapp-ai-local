// Para a central e os serviços do Docker, preservando a sessão do WhatsApp e o histórico.
// Usado por "Parar WhatsApp Central.cmd" e `npm run stop`. Em Node: o antivírus colocava stop.ps1 em quarentena.
const {stopCentral}=require('./start-central.cjs');
stopCentral().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error.message);process.exitCode=1;});
