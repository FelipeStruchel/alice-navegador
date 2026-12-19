// Roda no Node do Windows. Encaminha <bindHost>:<porta> -> 127.0.0.1:<porta> (loopback do Chrome).
import net from 'node:net';

const [bindHost, port] = [process.argv[2], Number(process.argv[3])];
net
  .createServer((c) => {
    const u = net.connect(port, '127.0.0.1');
    c.pipe(u).pipe(c);
    const fim = () => {
      c.destroy();
      u.destroy();
    };
    c.on('error', fim);
    u.on('error', fim);
  })
  .listen(port, bindHost, () => console.log('relay ok', bindHost, port));
