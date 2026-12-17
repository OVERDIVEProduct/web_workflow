import mysql from 'mysql2/promise';
import {createMetadataFeed} from '../../src/metadataFeed.js';

const pool=mysql.createPool({
  host:'127.0.0.1',
  port:Number(process.env.S10_MYSQL_TEST_PORT),
  user:'overdrive_s10_test',
  password:process.env.S10_MYSQL_TEST_PASSWORD,
  database:'overdrive_s10_event_test',
  allowPublicKeyRetrieval:true,
  connectionLimit:1,
});
const seen=[];
const feed=createMetadataFeed(pool,{
  onBatch:async events=>seen.push(...events.map(event=>event.cursor.toString())),
  onError:error=>{throw error;},
});
process.on('message',async message=>{
  if(message!=='tick')return;
  try{
    await feed.tick();
    process.send?.({seen,cursor:feed.cursor()});
  }catch(error){
    process.send?.({error:error.code??error.message});
  }
});
process.once('disconnect',async()=>{
  await feed.stop();
  await pool.end();
});
